import { createServer } from 'node:http'

export async function startDemo() {
  const server = createServer((request, response) => {
    const recover = ['/healthy', '/partial'].includes(request.url)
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
<label for="draft">Write an answer</label><textarea id="draft"></textarea><label for="notes">Extra notes</label><textarea id="notes"></textarea><label for="password">Password</label><input id="password" type="password">
<script>
  const draft = document.querySelector('#draft');
  if (location.pathname === '/session-only') {
    draft.value = sessionStorage.getItem('draft') || '';
    draft.addEventListener('input', () => sessionStorage.setItem('draft', draft.value));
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
