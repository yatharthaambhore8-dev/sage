// Puts uv.exe next to the other resources. The installed app uses it to set up the voice engine.
import { execFileSync } from 'node:child_process'
import { copyFileSync } from 'node:fs'

const found = execFileSync('where.exe', ['uv.exe'], { encoding: 'utf8' }).split(/\r?\n/)[0]
copyFileSync(found, 'resources/uv.exe')
console.log(`uv copied from ${found}`)
