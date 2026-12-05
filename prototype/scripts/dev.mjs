// Runs the API server (with --watch) and the Vite dev server together.
import { spawn } from 'node:child_process'

const procs = [
  spawn('node', ['--watch', 'server/main.ts'], { stdio: 'inherit' }),
  spawn('npx', ['vite', 'web', '--port', '5173'], { stdio: 'inherit' }),
]
const stop = () => procs.forEach((p) => p.kill())
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
procs.forEach((p) => p.on('exit', stop))
