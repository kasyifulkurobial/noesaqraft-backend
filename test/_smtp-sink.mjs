// A tiny SMTP server for the e2e suites: it accepts mail on 127.0.0.1:MAIL_SINK_PORT (default 2525) and appends every message to
// MAIL_SINK_FILE (default <tmp>/nusa-mail-sink.jsonl) as one JSON line, so no test ever sends a real email.
// A recipient whose address starts with "reject@" is refused (550), to exercise the failure path.
// Run it before the API:  node test/_smtp-sink.mjs
// Start the API with:     SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_USER= SMTP_PASS= EMAIL_FROM=tests@nusa.test
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PORT = Number(process.env.MAIL_SINK_PORT || 2525);
export const SINK_FILE = process.env.MAIL_SINK_FILE || path.join(os.tmpdir(), 'nusa-mail-sink.jsonl');

const server = net.createServer((socket) => {
  let buffer = '';
  let inData = false;
  let msg = { from: '', to: [], data: '' };
  const reply = (line) => socket.write(`${line}\r\n`);
  reply('220 nusa-test-sink ESMTP');
  socket.on('data', (chunk) => {
    buffer += chunk.toString('latin1');
    for (;;) {
      if (inData) {
        const end = buffer.indexOf('\r\n.\r\n');
        if (end === -1) return;
        msg.data = buffer.slice(0, end);
        buffer = buffer.slice(end + 5);
        inData = false;
        fs.appendFileSync(SINK_FILE, JSON.stringify({ at: new Date().toISOString(), from: msg.from, to: msg.to, data: msg.data }) + '\n');
        msg = { from: '', to: [], data: '' };
        reply('250 2.0.0 queued');
        continue;
      }
      const eol = buffer.indexOf('\r\n');
      if (eol === -1) return;
      const line = buffer.slice(0, eol);
      buffer = buffer.slice(eol + 2);
      const cmd = line.toUpperCase();
      if (cmd.startsWith('EHLO')) { socket.write('250-nusa-test-sink\r\n250 8BITMIME\r\n'); }
      else if (cmd.startsWith('HELO')) reply('250 nusa-test-sink');
      else if (cmd.startsWith('MAIL FROM')) { msg.from = line.slice(10).replace(/[<>]/g, '').trim().split(' ')[0]; reply('250 2.1.0 ok'); }
      else if (cmd.startsWith('RCPT TO')) {
        const to = line.slice(8).replace(/[<>]/g, '').trim().split(' ')[0];
        if (to.toLowerCase().startsWith('reject@')) reply('550 5.1.1 mailbox unavailable');
        else { msg.to.push(to); reply('250 2.1.5 ok'); }
      }
      else if (cmd === 'DATA') { if (msg.to.length === 0) reply('554 5.5.1 no valid recipients'); else { inData = true; reply('354 end with <CRLF>.<CRLF>'); } }
      else if (cmd === 'RSET') { msg = { from: '', to: [], data: '' }; reply('250 ok'); }
      else if (cmd === 'NOOP') reply('250 ok');
      else if (cmd === 'QUIT') { reply('221 bye'); socket.end(); return; }
      else reply('502 5.5.2 command not recognized');
    }
  });
  socket.on('error', () => {});
});

server.listen(PORT, '127.0.0.1', () => console.log(`SMTP sink on 127.0.0.1:${PORT}, messages in ${SINK_FILE}`));
