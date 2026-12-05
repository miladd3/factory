Tree-sitter in Node 26 via WASM only: use `@vscode/tree-sitter-wasm@0.3.1` (one package, 22 MB, no deps); verified TS/TSX/JS/Python/Rust definitions and calls, with tested queries below.

# Tree-sitter WASM in Node 26 (verified 2026-12-05, Node v26.14.0)

The probe is `/tmp/claude-1000/s/752158979880/scratchpad/ts-probe/probe.mjs`, which may be cleaned up. Both options below load all five grammars, parse the samples and give identical output for every definition and call.

## Choice

**Chosen: `@vscode/tree-sitter-wasm@0.3.1`.** It is one package with no dependencies and no install scripts. It takes 22 MB installed and contains a UMD/CJS web-tree-sitter runtime plus 17 grammar `.wasm` files. Grammar ABIs: typescript and tsx are 14; javascript, python and rust are 15.

**Alternative (also verified): the official packages.**

| package | version | wasm shipped | ABI |
|---|---|---|---|
| web-tree-sitter | 0.27.2 | `web-tree-sitter.wasm` (runtime) | n/a |
| tree-sitter-typescript | 0.23.2 | `tree-sitter-typescript.wasm`, `tree-sitter-tsx.wasm` | 14 |
| tree-sitter-javascript | 0.25.0 | `tree-sitter-javascript.wasm` | 15 |
| tree-sitter-python | 0.25.0 | `tree-sitter-python.wasm` | 15 |
| tree-sitter-rust | 0.24.0 | `tree-sitter-rust.wasm` | 14 |

These take 76 MB installed: the C sources plus native prebuilds for six platforms. They also pull in `node-addon-api`, `node-gyp-build` and a nested `tree-sitter-javascript@0.23.1`. Each grammar has an `install: node-gyp-build` script, so npm warns that the script needs approval. The script is not needed for WASM, so `--ignore-scripts` is fine. Only about 5 MB of the 76 MB is used at runtime. Use this route if you want exact, pinned grammar versions and native ESM named exports.

Rejected: `tree-sitter-wasms@0.1.13`. All five of its grammars fail `Language.load` with web-tree-sitter 0.27, because they were built with an old ABI and emscripten.

## Locating the wasm files at runtime

```js
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

// @vscode/tree-sitter-wasm (no "exports" map, so subpaths resolve)
const wasmPath = (file) => require.resolve(`@vscode/tree-sitter-wasm/wasm/${file}`);
// files: tree-sitter-typescript.wasm, tree-sitter-tsx.wasm, tree-sitter-javascript.wasm,
//        tree-sitter-python.wasm, tree-sitter-rust.wasm

// official packages: the wasm sits at each package root
// require.resolve('tree-sitter-typescript/tree-sitter-tsx.wasm'), 'tree-sitter-rust/tree-sitter-rust.wasm', ...
```

`Parser.init()` finds the runtime wasm by itself in Node (`tree-sitter.wasm` or `web-tree-sitter.wasm`), so no `locateFile` is needed.

## API (web-tree-sitter >= 0.25, same shape in the vscode bundle)

Before 0.25 there was a default export `Parser` and you called `Parser.Language.load` and `language.query(src)`. From 0.25 on there are named exports, and a `Query` is built with its constructor.

```js
// official:  import { Parser, Language, Query } from 'web-tree-sitter';
// vscode:    UMD/CJS, so use the default import
import ts from '@vscode/tree-sitter-wasm';
const { Parser, Language, Query } = ts;

await Parser.init();                                   // once per process
const lang = await Language.load(wasmPath('tree-sitter-rust.wasm')); // path | URL | Uint8Array
const parser = new Parser(); parser.setLanguage(lang); // one parser per language (or call setLanguage to switch)
const q = new Query(lang, QUERY_SRC);                  // compile once per language; it throws on a bad pattern
const tree = parser.parse(source);
for (const m of q.matches(tree.rootNode)) { m.patternIndex; m.captures /* [{name, node}] */ }
for (const c of q.captures(tree.rootNode)) { c.name; c.node.text; c.node.startPosition.row /* 0-based */ }
tree.delete();                                         // trees live in wasm memory, so free them
```

Node fields used: `startIndex`, `endIndex`, `startPosition.row`, `endPosition.row` and `text`. `lang.abiVersion` gives the ABI.

## Extraction approach (as in the probe)

1. Run the definition query with `matches()`. Each match has a `@definition.<kind>` capture (the whole node, which gives the line range) and a `@name` capture.
2. One node can match more than one pattern. For example, a function inside a class is both a method and a function, and `const f = () => …` is both a function and a const. **Keep the match with the lowest `patternIndex`.** The queries list the more specific patterns first. Key the matches by `startIndex:endIndex:name`.
3. The container is the innermost definition whose byte range encloses this one (class, impl, trait or mod). This gives names like `Circle.area` and `Point.new`.
4. Run the call query with `captures()` and give each callee to the innermost definition that encloses it.

Performance: a 2001-line, 70 KB TS file parses in about 14 ms. Parse, both queries and a naive O(calls × defs) attribution take about 52 ms together. Times are the same for both runtimes.

Known limitations:
- Calls inside Rust macro bodies are not parsed, because a macro body is a token tree. In `format!("{}", self.area())` only `format!` is recorded.
- Callees are bare names: `obj.foo()` gives `foo`, `Self::validate()` gives `validate`, `new Store()` gives `Store`.
- A Python decorated method's range starts at its `def` line, not at the decorator.

## Queries

### TypeScript and TSX (same query for both grammars)

```
(function_declaration name: (identifier) @name) @definition.function
(generator_function_declaration name: (identifier) @name) @definition.function
(class_declaration name: (type_identifier) @name) @definition.class
(abstract_class_declaration name: (type_identifier) @name) @definition.class
(method_definition name: [(property_identifier) (private_property_identifier)] @name) @definition.method
(abstract_method_signature name: (property_identifier) @name) @definition.method
(public_field_definition name: (property_identifier) @name value: [(arrow_function) (function_expression)]) @definition.method
(interface_declaration name: (type_identifier) @name) @definition.interface
(type_alias_declaration name: (type_identifier) @name) @definition.type
(enum_declaration name: (identifier) @name) @definition.enum
(lexical_declaration (variable_declarator name: (identifier) @name value: [(arrow_function) (function_expression)])) @definition.function
(variable_declaration (variable_declarator name: (identifier) @name value: [(arrow_function) (function_expression)])) @definition.function
(program (lexical_declaration (variable_declarator name: (identifier) @name)) @definition.const)
(program (export_statement (lexical_declaration (variable_declarator name: (identifier) @name)) @definition.const))
```

### JavaScript (class names are `identifier`, fields are `field_definition property:`)

```
(function_declaration name: (identifier) @name) @definition.function
(generator_function_declaration name: (identifier) @name) @definition.function
(class_declaration name: (identifier) @name) @definition.class
(method_definition name: [(property_identifier) (private_property_identifier)] @name) @definition.method
(field_definition property: (property_identifier) @name value: [(arrow_function) (function_expression)]) @definition.method
(lexical_declaration (variable_declarator name: (identifier) @name value: [(arrow_function) (function_expression)])) @definition.function
(variable_declaration (variable_declarator name: (identifier) @name value: [(arrow_function) (function_expression)])) @definition.function
(program (lexical_declaration (variable_declarator name: (identifier) @name)) @definition.const)
(program (export_statement (lexical_declaration (variable_declarator name: (identifier) @name)) @definition.const))
```

### Calls for TS, TSX and JS

```
(call_expression function: (identifier) @callee)
(call_expression function: (member_expression property: [(property_identifier) (private_property_identifier)] @callee))
(new_expression constructor: (identifier) @callee)
```

### Python definitions

```
(class_definition body: (block (function_definition name: (identifier) @name) @definition.method))
(class_definition body: (block (decorated_definition definition: (function_definition name: (identifier) @name) @definition.method)))
(function_definition name: (identifier) @name) @definition.function
(class_definition name: (identifier) @name) @definition.class
(module (expression_statement (assignment left: (identifier) @name)) @definition.const)
```

### Python calls

```
(call function: (identifier) @callee)
(call function: (attribute attribute: (identifier) @callee))
```

### Rust definitions

```
(impl_item body: (declaration_list (function_item name: (identifier) @name) @definition.method))
(trait_item body: (declaration_list (function_item name: (identifier) @name) @definition.method))
(trait_item body: (declaration_list (function_signature_item name: (identifier) @name) @definition.method))
(function_item name: (identifier) @name) @definition.function
(struct_item name: (type_identifier) @name) @definition.struct
(enum_item name: (type_identifier) @name) @definition.enum
(union_item name: (type_identifier) @name) @definition.struct
(trait_item name: (type_identifier) @name) @definition.trait
(type_item name: (type_identifier) @name) @definition.type
(const_item name: (identifier) @name) @definition.const
(static_item name: (identifier) @name) @definition.const
(mod_item name: (identifier) @name) @definition.module
(macro_definition name: (identifier) @name) @definition.macro
(impl_item type: [(type_identifier) @name (generic_type type: (type_identifier) @name) (scoped_type_identifier name: (type_identifier) @name)]) @definition.impl
```

### Rust calls (`@callee.macro` is recorded as `name!`)

```
(call_expression function: (identifier) @callee)
(call_expression function: (field_expression field: (field_identifier) @callee))
(call_expression function: (scoped_identifier name: (identifier) @callee))
(call_expression function: (generic_function function: [(identifier) @callee (field_expression field: (field_identifier) @callee) (scoped_identifier name: (identifier) @callee)]))
(macro_invocation macro: (identifier) @callee.macro)
```
