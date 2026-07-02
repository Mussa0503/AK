/**
 * 安科生成器 — WebSocket 协作服务器
 * 
 * 启动:  node server.js [port]
 * 默认端口: 3000
 * 
 * 所有客户端连接到 ws://<host>:<port> 即可联机协作
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.PORT || process.argv[2] || 3000);
const STATE_FILE = path.join(__dirname, 'server_state.json');

// ─── Serve static files (index.html) ───
const server = http.createServer((req, res) => {
  // CORS headers for WebSocket compatibility
  res.setHeader('Access-Control-Allow-Origin', '*');

  let filePath = req.url === '/' ? '/index.html' : req.url;
  filePath = path.join(__dirname, filePath);

  // Only serve index.html
  if (filePath !== path.join(__dirname, 'index.html')) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(500);
      res.end('Server error');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(data);
  });
});

// ─── WebSocket (using built-in techniques to avoid external deps) ───
// We'll use the 'ws' approach: since we can't npm install easily,
// let's use a lightweight approach. Actually, let's use a simple
// HTTP long-polling fallback, but WebSocket is much better.

// Since we're running with the bundled Node, we can install ws on first run.
// But to keep it zero-dependency, let me implement a minimal WebSocket server.

// Actually, let me check if ws is available, and install if not.
let WebSocket;
try {
  WebSocket = require('ws');
} catch (e) {
  // Install ws on the fly
  const { execSync } = require('child_process');
  console.log('Installing ws package...');
  try {
    execSync('npm install ws', { cwd: __dirname, stdio: 'pipe' });
    WebSocket = require('ws');
    console.log('ws package installed.');
  } catch (installErr) {
    console.error('Failed to install ws. Please run: npm install ws');
    console.error('Then restart the server.');
    process.exit(1);
  }
}

// ─── Game State ───
let gameState = {};
let stateVersion = 0;

// Load saved state if exists
try {
  if (fs.existsSync(STATE_FILE)) {
    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    gameState = JSON.parse(raw);
    console.log(`Loaded state from ${STATE_FILE}`);
  }
} catch (e) {
  console.log('No saved state found, starting fresh.');
}

function saveStateToDisk() {
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(gameState, null, 2), 'utf8');
  } catch (e) {
    console.error('Failed to save state:', e.message);
  }
}

// Auto-save every 30 seconds
setInterval(saveStateToDisk, 30000);

// ─── WebSocket Server ───
const wss = new WebSocket.Server({ server });
const clients = new Map(); // ws -> { id, label }

function broadcast(message, exclude = null) {
  const data = JSON.stringify(message);
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN && client !== exclude) {
      client.send(data);
    }
  });
}

function broadcastAll(message) {
  const data = JSON.stringify(message);
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  });
}

function broadcastPlayerCount() {
  broadcastAll({
    type: 'playerCount',
    count: wss.clients.size,
    players: Array.from(clients.values()).map(c => c.label),
  });
}

wss.on('connection', (ws, req) => {
  const clientId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const clientIP = req.socket.remoteAddress;
  
  clients.set(ws, { id: clientId, label: `玩家${wss.clients.size}` });

  console.log(`[+] Client ${clientId} connected (${clientIP})`);

  // Send current state to the new client
  ws.send(JSON.stringify({
    type: 'init',
    data: gameState,
    version: stateVersion,
  }));

  broadcastPlayerCount();

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (e) {
      return;
    }

    switch (msg.type) {
      case 'sync':
        // Client is sharing its full state
        gameState = msg.data;
        stateVersion++;
        // Save to disk
        saveStateToDisk();
        // Broadcast to all OTHER clients
        broadcast({
          type: 'update',
          data: gameState,
          version: stateVersion,
          from: clients.get(ws)?.id,
        }, ws);
        break;

      case 'rename':
        // Client wants to set their display name
        if (msg.label && clients.has(ws)) {
          const info = clients.get(ws);
          info.label = msg.label;
          broadcastPlayerCount();
        }
        break;

      default:
        break;
    }
  });

  ws.on('close', () => {
    console.log(`[-] Client ${clientId} disconnected`);
    clients.delete(ws);
    broadcastPlayerCount();
    // Save state when someone disconnects (in case of last player)
    saveStateToDisk();
  });

  ws.on('error', (err) => {
    console.error(`[!] Client ${clientId} error:`, err.message);
    clients.delete(ws);
  });
});

// ─── Start Server ───
server.listen(PORT, () => {
  console.log('');
  console.log('╔══════════════════════════════════════════╗');
  console.log('║     安科生成器 · 联机协作服务器          ║');
  console.log('╠══════════════════════════════════════════╣');
  console.log(`║  网页:  http://localhost:${PORT}          ║`);
  console.log(`║  WS:    ws://localhost:${PORT}             ║`);
  console.log('║                                          ║');
  console.log('║  局域网其他设备:                          ║');
  const os = require('os');
  const ifaces = os.networkInterfaces();
  Object.keys(ifaces).forEach(ifname => {
    ifaces[ifname].forEach(iface => {
      if (iface.family === 'IPv4' && !iface.internal) {
        console.log(`║    http://${iface.address}:${PORT}      `);
        console.log(`║    ws://${iface.address}:${PORT}         `);
      }
    });
  });
  console.log('╚══════════════════════════════════════════╝');
  console.log('');
  console.log('按 Ctrl+C 停止服务器');
});
