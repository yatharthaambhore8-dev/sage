// A stand-in for the Gemini API, so Sage can be tested without a key and without sending anything.
// It speaks the same streaming format as the Interactions API. Answers are written by the test.
import { createServer } from 'node:http'

export const say = (text, spoken = text, lang = 'hi') => ({
  text: `<say lang="${lang}">${spoken}</say><show>${text}</show>`
})
export const tool = (name, args = {}) => ({ tool: name, args })

/**
 * `answer(request)` returns one step, or { status } for an error.
 * request: { text, audio, images, results, body }
 */
export async function startMock(answer) {
  const seen = []
  let nextId = 1

  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const json = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.headers['x-goog-api-key'] !== 'test-key') {
      return json(400, {
        error: { code: 400, message: 'API key not valid', status: 'INVALID_ARGUMENT' }
      })
    }
    if (req.method === 'GET') {
      return json(200, {
        models: [
          { name: 'models/gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite' },
          { name: 'models/gemini-3.8-flash-tts', displayName: 'Not a chat model' }
        ]
      })
    }

    const body = JSON.parse(Buffer.concat(chunks).toString())
    const steps = body.input
    const lastUser = steps.findLast((s) => s.type === 'user_input')
    const after = steps.slice(steps.lastIndexOf(lastUser) + 1)
    const request = {
      body,
      text: lastUser.content
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n'),
      audio: lastUser.content.filter((c) => c.type === 'audio').length,
      images: steps.flatMap((s) => s.content ?? s.result ?? []).filter((c) => c.type === 'image')
        .length,
      results: after
        .filter((s) => s.type === 'function_result')
        .map((s) => ({ name: s.name, error: s.is_error, data: JSON.parse(s.result[0].text) }))
    }
    seen.push(request)
    const step = await answer(request)
    if (step.status) {
      return json(step.status, { error: { code: step.status, message: step.message ?? 'x' } })
    }

    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (event_type, data) => {
      if (!res.destroyed) {
        res.write(`event: ${event_type}\ndata: ${JSON.stringify({ event_type, ...data })}\n\n`)
      }
    }
    send('interaction.created', { interaction: { id: '', status: 'in_progress' } })
    send('step.start', { index: 0, step: { type: 'thought' } })
    send('step.delta', { index: 0, delta: { type: 'thought_signature', signature: 'c2ln' } })
    send('step.stop', { index: 0 })
    if (step.tool) {
      const id = `call_${nextId++}`
      send('step.start', {
        index: 1,
        step: { type: 'function_call', id, name: step.tool, arguments: {} }
      })
      send('step.delta', {
        index: 1,
        delta: { type: 'arguments_delta', arguments: JSON.stringify(step.args) }
      })
    } else {
      send('step.start', { index: 1, step: { type: 'model_output', content: [] } })
      // Small pieces that cut through tags, like real streaming does.
      for (let i = 0; i < step.text.length; i += 9) {
        send('step.delta', { index: 1, delta: { type: 'text', text: step.text.slice(i, i + 9) } })
        await new Promise((r) => setTimeout(r, step.slow ?? 4))
      }
    }
    send('step.stop', { index: 1 })
    send('interaction.completed', { interaction: { id: '', status: 'completed' } })
    res.end()
  })

  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen,
    last: () => seen.at(-1),
    close: () => server.close()
  }
}
