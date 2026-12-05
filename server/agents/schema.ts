// Structured-output schemas in the strict form OpenAI-style structured output requires (codex
// `outputSchema`): every object lists all its properties as required, optional ones become nullable,
// and no extra properties are allowed. The claude CLI accepts the same form.
export function strictSchema(schema: any): any {
  if (Array.isArray(schema)) return schema.map(strictSchema)
  if (!schema || typeof schema !== 'object') return schema
  const out: any = {}
  for (const [k, v] of Object.entries(schema)) out[k] = k === 'properties' ? v : strictSchema(v)
  if (schema.type === 'object' && schema.properties) {
    const required = new Set<string>(schema.required ?? [])
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => {
      const p = strictSchema(v)
      return [k, required.has(k) ? p : { anyOf: [p, { type: 'null' }] }]
    }))
    out.required = Object.keys(schema.properties)
    out.additionalProperties = false
  }
  return out
}
