import { createServer } from 'node:http'

export async function startDemo() {
  const server = createServer((request, response) => {
    if (request.url === '/api/draft' && request.method === 'POST') {
      response.writeHead(204).end()
      return
    }
    const recover = ['/healthy', '/partial', '/stale-tab'].includes(request.url)
    if (request.url === '/unavailable' && request.headers.cookie?.includes('visited=1')) {
      response.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end('<label for="draft">Draft</label><textarea id="draft"></textarea>')
      return
    }
    if (request.url === '/unavailable') response.setHeader('Set-Cookie', 'visited=1; Path=/')
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    response.end(`<!doctype html>
<html lang="en"><meta charset="utf-8"><title>Draft recovery demo</title>
<h1>${recover ? 'Recoverable draft' : 'Lost draft'}</h1>
<label for="draft">Write an answer</label><textarea autocomplete="off" id="draft"></textarea><label for="notes">Extra notes</label><textarea autocomplete="off" id="notes"></textarea><label for="password">Password</label><input id="password" type="password">
<output id="state" aria-live="polite"></output>
<script>
  if (location.pathname === '/framed' || location.pathname === '/framed-healthy') {
    const frame = document.createElement('iframe');
    frame.src = location.pathname === '/framed' ? '/code' : '/healthy';
    document.body.append(frame);
  }
  if (location.pathname === '/code') {
    for (const name of ['CodeMirror', 'ace_editor']) {
      const root = document.createElement('div');
      root.className = name;
      const input = document.createElement('textarea');
      root.append(input);
      document.body.append(root);
      let value = localStorage.getItem(name) || '';
      input.oninput = () => {
        value = input.value;
        input.value = '';
        if (name === 'CodeMirror') localStorage.setItem(name, value);
      };
      const editor = { focus: () => input.focus(), getValue: () => value };
      if (name === 'CodeMirror') root.CodeMirror = editor;
      else root.env = { editor };
    }
  }
  if (location.pathname === '/nested') {
    document.body.insertAdjacentHTML('beforeend', '<article contenteditable="true"><p contenteditable="true">Existing draft</p></article>');
  }
  if (location.pathname === '/keyboard') {
    const editor = document.createElement('article');
    editor.contentEditable = 'true';
    editor.innerText = localStorage.getItem('article') || 'Start writing';
    editor.addEventListener('keyup', () => localStorage.setItem('article', editor.innerText));
    document.body.append(editor);
  }
  const draft = document.querySelector('#draft');
  if (location.pathname === '/false-saved' || location.pathname === '/fallback') {
    const state = document.querySelector('#state');
    draft.value = localStorage.getItem('draft') || '';
    draft.addEventListener('input', async () => {
      state.textContent = 'Saving';
      const response = await fetch('/api/draft', { method: 'POST', body: draft.value });
      if (response.ok || location.pathname === '/fallback') localStorage.setItem('draft', draft.value);
      state.textContent = response.ok || location.pathname === '/false-saved' ? 'Saved' : 'Local copy';
    });
  }
  if (location.pathname === '/link' || location.pathname === '/broken-link') {
    draft.insertAdjacentHTML('beforebegin', '<label><input type="checkbox" checked>Update the URL when the input changes</label>');
    if (location.pathname === '/link') draft.value = decodeURIComponent(location.hash.slice(1));
    draft.oninput = () => history.replaceState(null, '', '#' + encodeURIComponent(draft.value));
  }
  if (location.pathname === '/session-only') {
    draft.value = sessionStorage.getItem('draft') || '';
    draft.addEventListener('input', () => sessionStorage.setItem('draft', draft.value));
  }
  if (location.pathname === '/login-prompt') {
    const login = document.querySelector('#password');
    login.type = 'text';
    draft.oninput = () => { login.type = 'password'; };
  }
  if (location.pathname === '/stale-tab') {
    window.addEventListener('pagehide', () => localStorage.setItem('draft', draft.value));
  }
  const notes = document.querySelector('#notes');
  ${request.url === '/online-only' ? "draft.value = localStorage.getItem('draft') || ''; draft.addEventListener('input', () => { if (navigator.onLine) localStorage.setItem('draft', draft.value); });" : ''}
  ${request.url === '/delayed' ? "const pending = localStorage.getItem('draft'); if (pending) setTimeout(() => draft.value = pending, 250); draft.addEventListener('input', () => localStorage.setItem('draft', draft.value));" : ''}
  ${recover ? "draft.value = localStorage.getItem('draft') || ''; draft.addEventListener('input', () => localStorage.setItem('draft', draft.value));" : ''}
  ${request.url === '/healthy' ? "notes.value = localStorage.getItem('notes') || ''; notes.addEventListener('input', () => localStorage.setItem('notes', notes.value));" : ''}
</script></html>`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { server, url: 'http://127.0.0.1:' + server.address().port }
}
