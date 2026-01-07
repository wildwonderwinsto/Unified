import dotenv from "dotenv";
import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import { fileURLToPath } from 'url';
import { createBareServer } from "@tomphttp/bare-server-node";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const httpServer = createServer();

// Initialize Bare Server for proxy
const bare = createBareServer("/bare/");

// Handle WebSocket upgrades for proxy
httpServer.on("upgrade", (req, socket, head) => {
  if (bare.shouldRoute(req)) {
    bare.routeUpgrade(req, socket, head);
  } else {
    // Socket.IO handles its own upgrades
  }
});

// Handle HTTP requests
httpServer.on("request", (req, res) => {
  if (bare.shouldRoute(req)) {
    bare.routeRequest(req, res);
  } else {
    app(req, res);
  }
});

const PORT = process.env.PORT || 3000;

// Configure Socket.IO
const io = new Server(httpServer, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  },
  transports: ['websocket', 'polling'],
  pingInterval: 25000,
  pingTimeout: 20000,
  perMessageDeflate: true,
  maxHttpBufferSize: 1e6,
  connectTimeout: 10000
});

app.use(cors());

// Static file serving with caching
app.use(express.static(path.join(__dirname, 'dist'), {
  etag: true,
  lastModified: true,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-cache');
    } else if (/\.(js|css|woff2?|ttf)$/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
    } else if (/\.(png|jpg|jpeg|gif|svg|webp)$/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
    }
  }
}));

// Proxy endpoint for video sources (ad-filtered)
app.get('/api/proxy', async (req, res) => {
  const url = req.query.url;
  if (!url) {
    return res.status(400).json({ error: 'URL required' });
  }
  
  try {
    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Referer': new URL(url).origin
      }
    });
    
    const contentType = response.headers.get('content-type');
    if (contentType) res.setHeader('Content-Type', contentType);
    
    const reader = response.body?.getReader();
    if (reader) {
      const pump = async () => {
        const { done, value } = await reader.read();
        if (done) {
          res.end();
          return;
        }
        res.write(value);
        pump();
      };
      pump();
    } else {
      const text = await response.text();
      res.send(text);
    }
  } catch (error) {
    res.status(500).json({ error: 'Proxy failed' });
  }
});

// User tracking for Socket.IO
const users = new Map();
const MAX_USERS = 200;
let chatEnabled = false;
let activeEffects = {
  matrix: false,
  invert: false,
  glitch: false,
  rotate: false,
  freeze: false
};

setInterval(() => {
  const now = Date.now();
  const STALE_THRESHOLD = 60000;
  
  for (const [id, user] of users.entries()) {
    if (now - user.timestamp > STALE_THRESHOLD) {
      users.delete(id);
    }
  }
  
  if (users.size < MAX_USERS) {
    io.emit('user_list', Array.from(users.values()).slice(0, 100));
  }
}, 30000);

const getUserList = () => Array.from(users.values()).slice(0, 100);

io.on('connection', (socket) => {
  if (users.size >= MAX_USERS) {
    socket.emit('server_full', { message: 'Server at capacity' });
    socket.disconnect(true);
    return;
  }

  console.log(`User connected: ${socket.id}`);
  
  users.set(socket.id, {
    id: socket.id,
    name: 'Anonymous',
    page: 'Launcher',
    activity: 'Idle',
    device: 'Unknown',
    poster: '',
    timestamp: Date.now()
  });
  
  socket.emit('user_list', getUserList());
  socket.emit('chat_status', chatEnabled);
  socket.emit('admin_state_update', { effects: activeEffects, chat: chatEnabled });

  if (activeEffects.matrix) socket.emit('execute_command', { type: 'matrix', payload: true });
  if (activeEffects.invert) socket.emit('execute_command', { type: 'invert', payload: true });
  if (activeEffects.glitch) socket.emit('execute_command', { type: 'glitch', payload: true });
  if (activeEffects.rotate) socket.emit('execute_command', { type: 'rotate', payload: true });
  if (activeEffects.freeze) socket.emit('execute_command', { type: 'freeze', payload: true });

  socket.on('request_admin_state', () => {
    socket.emit('admin_state_update', { effects: activeEffects, chat: chatEnabled });
  });

  socket.on('set_identity', (name) => {
    const user = users.get(socket.id);
    if (user) {
      user.name = name;
      user.timestamp = Date.now();
      if (!socket._lastIdentityBroadcast || Date.now() - socket._lastIdentityBroadcast > 2000) {
        io.emit('user_list', getUserList());
        socket._lastIdentityBroadcast = Date.now();
      }
    }
  });

  socket.on('update_activity', (data) => {
    const user = users.get(socket.id);
    if (user) {
      if (data.page) user.page = data.page;
      if (data.activity) user.activity = data.activity;
      if (data.device) user.device = data.device;
      if (data.poster !== undefined) user.poster = data.poster;
      user.timestamp = Date.now();
      
      if (!socket._lastActivityBroadcast || Date.now() - socket._lastActivityBroadcast > 5000) {
        io.emit('user_list', getUserList());
        socket._lastActivityBroadcast = Date.now();
      }
    }
  });

  socket.on('admin_command', (command) => {
    console.log(`[ADMIN CMD] Type: ${command.type}`);

    if (command.type === 'matrix') activeEffects.matrix = !!command.payload;
    if (command.type === 'invert') activeEffects.invert = !!command.payload;
    if (command.type === 'glitch') activeEffects.glitch = !!command.payload;
    if (command.type === 'rotate') activeEffects.rotate = !!command.payload;
    if (command.type === 'freeze') activeEffects.freeze = true;
    if (command.type === 'unfreeze') activeEffects.freeze = false;
    
    if (command.type === 'reset') {
      activeEffects = { matrix: false, invert: false, glitch: false, rotate: false, freeze: false };
      chatEnabled = false;
      io.emit('chat_status', false);
    }

    io.emit('admin_state_update', { effects: activeEffects, chat: chatEnabled });

    if (command.target === 'all') {
      socket.broadcast.emit('execute_command', command);
    } else {
      io.to(command.target).emit('execute_command', command);
    }
  });
  
  socket.on('admin_toggle_chat', (isEnabled) => {
    chatEnabled = !!isEnabled;
    io.emit('chat_status', chatEnabled);
    io.emit('admin_state_update', { effects: activeEffects, chat: chatEnabled });
    if (chatEnabled) socket.broadcast.emit('execute_command', { type: 'open_chat', payload: true });
  });

  socket.on('send_chat', (msg) => {
    io.emit('receive_chat', { ...msg, fromId: socket.id });
  });

  socket.on('disconnect', () => {
    users.delete(socket.id);
    if (users.size < 50) {
      io.emit('user_list', getUserList());
    }
  });
});

app.get('/health', (req, res) => {
  res.send('WinstonStreams Server Online');
});

app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'dist', 'index.html'));
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received, closing server...');
  io.close(() => {
    httpServer.close(() => {
      console.log('Server closed');
      process.exit(0);
    });
  });
});

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`\nWinstonStreams Server running at http://localhost:${PORT}`);
  console.log(`Proxy enabled at /bare/`);
});
