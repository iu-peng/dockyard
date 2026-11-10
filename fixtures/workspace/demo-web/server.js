const http = require('http')
const server = http.createServer((_, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
  res.end('<h1>demo-web · Dockyard 托管服务已就绪</h1>')
})
server.listen(4399, () => console.log('demo-web listening on http://localhost:4399'))
