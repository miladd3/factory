The new build lives at the repo root and the M1 prototype moved to prototype/ (the owner chose "replace in place").

The request said both "build in this folder" and "don't modify the prototype", and the folder was the prototype. Asked once; the owner picked moving the prototype into `prototype/`. Its runtime folders (`.demo`, `.factory`) moved with it and the demo repo's worktree link was repaired with `git worktree repair`. A prototype dev server was still running from the old paths at the time and was left alone.
