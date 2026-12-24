import http from 'node:http';

// A pretend checking service, so tests cost nothing. "script" decides each reply.
export async function startFakeService() {
  const calls = [];
  const state = { script: null };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks));
    calls.push(body);
    const reply = await state.script(body, calls.length);
    if (reply.error) {
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ type: 'error', error: { type: reply.error, message: 'test' } }));
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    const send = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    const usage = { input_tokens: 1000, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    send({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage } });
    send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } });
    if (reply.breakOff) {
      send({ type: 'error', error: { type: 'overloaded_error', message: 'test' } });
      return res.end();
    }
    send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: reply.text ?? JSON.stringify(reply.data) } });
    send({ type: 'content_block_stop', index: 0 });
    send({ type: 'message_delta', delta: { stop_reason: reply.stop ?? 'end_turn', stop_sequence: null }, usage: { output_tokens: 500 } });
    send({ type: 'message_stop' });
    res.end();
  });
  await new Promise((r) => server.listen(Number(process.env.FAKE_PORT ?? 0), r));
  return { calls, state, url: `http://127.0.0.1:${server.address().port}`, stop: () => server.close() };
}

const kindOf = (body) => {
  const s = body.system[0].text;
  if (s.includes('question paper. List every question')) return 'paper';
  if (s.includes("teacher's answer key, and a list")) return 'key';
  if (s.includes('Describe every numbered page')) return 'sheets';
  return 'mark';
};
const lastText = (body) => body.messages[0].content.at(-1).text;

// Sensible replies for a small paper: Q1, Q2, and Q3 OR Q4.
export function goodReply(body) {
  const kind = kindOf(body);
  if (kind === 'paper') {
    const question = (label, maxMarks, over) => ({ label, text: `Question ${label}`, maxMarks, marksPrinted: label !== '1', solution: 'working', answer: `x = ${label}`, problem: null, ...over });
    return { data: {
      printedTotal: 10,
      questions: [question('1', 2), question('2', 3), question('3', 4), question('3 OR', 4)],
      choices: [{ choose: 1, options: [['3'], ['3 OR']] }],
    } };
  }
  if (kind === 'key') {
    return { data: { answers: ['1', '2', '3', '3 OR'].map((label) => ({
      label, keyAnswer: label === '3 OR' ? null : 'x = 1', result: { 2: 'different', '3 OR': 'missing' }[label] ?? 'same',
      note: label === '2' ? 'The key has a sign mistake.' : null, answer: `x = ${label}`, marking: 'Formula 1, answer 1',
    })) } };
  }
  if (kind === 'sheets') {
    const [from, to] = lastText(body).match(/\d+/g).map(Number);
    return { data: { pages: Array.from({ length: to - from + 1 }, (_, i) => from + i).map((page) => ({
      page, newStudent: page % 2 === 1, name: page % 2 === 1 ? `Student ${(page + 1) / 2}` : null, className: '10', subject: 'Maths', testNumber: null,
      quality: page === 4 ? 'hard' : 'good', cut: page === 4, sideways: false,
    })) } };
  }
  const ids = lastText(body).match(/q\d+(?= \()/g);
  return { data: { unmatched: [], answers: ids.map((questionId, i) => ({
    questionId, topic: 'Algebra', attempts: questionId === 'q4' ? [] : [{
      page: 1, position: i * 20, crossedOut: false, readable: 'yes', work: '2x = 4, x = 3',
      steps: [{ step: 'Formula', outOf: 1, marks: 1, reason: 'correct' }, { step: 'Answer', outOf: 1, marks: 0, reason: 'wrong value' }],
      mistake: 'Divided wrongly in the last step.', correctMethod: 'x = 4 ÷ 2 = 2', feedback: 'Good start. Check your division.', reviewReason: null,
    }],
  })) } };
}
export { kindOf };
