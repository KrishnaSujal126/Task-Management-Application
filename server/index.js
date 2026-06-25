import express from 'express';
import http from 'http';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import cors from 'cors';
import { Server } from 'socket.io';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: 'http://localhost:5173',
    methods: ['GET', 'POST', 'PUT', 'DELETE']
  }
});

const DB_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DB_DIR, 'db.json');
const JWT_SECRET = process.env.JWT_SECRET || 'task-manager-secret';

if (!existsSync(DB_DIR)) {
  mkdirSync(DB_DIR, { recursive: true });
}

function loadDB() {
  if (!existsSync(DB_FILE)) {
    const initial = { users: [], tasks: [] };
    writeFileSync(DB_FILE, JSON.stringify(initial, null, 2));
    return initial;
  }
  return JSON.parse(readFileSync(DB_FILE, 'utf-8'));
}

function saveDB(data) {
  writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

let db = loadDB();

app.use(cors({ origin: 'http://localhost:5173', credentials: true }));
app.use(express.json());

const ALLOWED_TASK_STATUSES = new Set(['pending', 'in-progress', 'completed']);
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function sendError(res, status, message, details = []) {
  return res.status(status).json({ message, details });
}

function isValidEmail(email) {
  return typeof email === 'string' && EMAIL_REGEX.test(email.trim().toLowerCase());
}

function isValidPassword(password) {
  return typeof password === 'string' && password.length >= 8;
}

function isValidDate(value) {
  if (!value) return true;
  const date = new Date(value);
  return !Number.isNaN(date.getTime());
}

function normalizeDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

function validateUserPayload(payload, requireName = false) {
  const errors = [];
  const email = payload.email?.trim();

  if (requireName && !payload.name?.trim()) {
    errors.push('Name is required.');
  }
  if (!email) {
    errors.push('Email is required.');
  } else if (!isValidEmail(email)) {
    errors.push('Email must be valid.');
  }
  if (!payload.password) {
    errors.push('Password is required.');
  } else if (!isValidPassword(payload.password)) {
    errors.push('Password must be at least 8 characters.');
  }
  return errors;
}

function validateTaskPayload({ title, dueDate, status }, isUpdate = false) {
  const errors = [];
  if (!isUpdate || title !== undefined) {
    if (!title?.trim()) {
      errors.push('Task title is required.');
    }
  }
  if (status !== undefined && !ALLOWED_TASK_STATUSES.has(status)) {
    errors.push('Status must be pending, in-progress, or completed.');
  }
  if (dueDate !== undefined && dueDate !== '' && !isValidDate(dueDate)) {
    errors.push('Due date must be a valid date.');
  }
  return errors;
}

function createToken(user) {
  return jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: '12h' });
}

function authMiddleware(req, res, next) {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Missing authorization token' });
  }
  const token = auth.split(' ')[1];
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    return next();
  } catch (error) {
    return res.status(401).json({ message: 'Invalid token' });
  }
}

app.post('/auth/register', asyncHandler(async (req, res) => {
  const { name, email, password } = req.body;
  const payload = { name, email, password };
  const errors = validateUserPayload(payload, true);
  if (errors.length) {
    return sendError(res, 400, 'Invalid registration data', errors);
  }
  const normalizedEmail = email.trim().toLowerCase();
  const existing = db.users.find((user) => user.email === normalizedEmail);
  if (existing) {
    return sendError(res, 409, 'Email already in use');
  }
  const hashed = await bcrypt.hash(password, 10);
  const user = {
    id: Date.now().toString(),
    name: name.trim(),
    email: normalizedEmail,
    password: hashed
  };
  db.users.push(user);
  saveDB(db);
  const token = createToken(user);
  res.json({ token, user: { id: user.id, name: user.name, email: user.email } });
}));

app.post('/auth/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const payload = { email, password };
  const errors = validateUserPayload(payload, false);
  if (errors.length) {
    return sendError(res, 400, 'Invalid login data', errors);
  }
  const normalizedEmail = email.trim().toLowerCase();
  const user = db.users.find((userRecord) => userRecord.email === normalizedEmail);
  if (!user || !(await bcrypt.compare(password, user.password))) {
    return sendError(res, 401, 'Invalid credentials');
  }
  const token = createToken(user);
  res.json({ token, user: { id: user.id, name: user.name, email: user.email } });
}));

app.get('/tasks', authMiddleware, (req, res) => {
  const tasks = db.tasks.filter((task) => task.userId === req.user.id);
  res.json(tasks);
});

app.post('/tasks', authMiddleware, asyncHandler(async (req, res) => {
  const { title, description, dueDate, status } = req.body;
  const payload = { title, dueDate, status };
  const errors = validateTaskPayload(payload);
  if (errors.length) {
    return sendError(res, 400, 'Invalid task data', errors);
  }
  const task = {
    id: Date.now().toString(),
    userId: req.user.id,
    title: title.trim(),
    description: (description || '').trim(),
    dueDate: normalizeDate(dueDate),
    status: status || 'pending',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  db.tasks.push(task);
  saveDB(db);
  io.to(req.user.id).emit('task:update', { type: 'created', task });
  res.status(201).json(task);
}));

app.put('/tasks/:id', authMiddleware, asyncHandler(async (req, res) => {
  const { id } = req.params;
  const task = db.tasks.find((taskRecord) => taskRecord.id === id && taskRecord.userId === req.user.id);
  if (!task) {
    return sendError(res, 404, 'Task not found');
  }
  const { title, description, dueDate, status } = req.body;
  const payload = { title, dueDate, status };
  const errors = validateTaskPayload(payload, true);
  if (errors.length) {
    return sendError(res, 400, 'Invalid task update data', errors);
  }
  if (title !== undefined) task.title = title.trim();
  if (description !== undefined) task.description = description.trim();
  if (dueDate !== undefined) task.dueDate = normalizeDate(dueDate);
  if (status !== undefined) task.status = status;
  task.updatedAt = new Date().toISOString();
  saveDB(db);
  io.to(req.user.id).emit('task:update', { type: 'updated', task });
  res.json(task);
}));

app.delete('/tasks/:id', authMiddleware, (req, res) => {
  const { id } = req.params;
  const index = db.tasks.findIndex((taskRecord) => taskRecord.id === id && taskRecord.userId === req.user.id);
  if (index === -1) {
    return res.status(404).json({ message: 'Task not found' });
  }
  const [deleted] = db.tasks.splice(index, 1);
  saveDB(db);
  io.to(req.user.id).emit('task:update', { type: 'deleted', task: deleted });
  res.json({ message: 'Task deleted' });
});

app.get('/profile', authMiddleware, (req, res) => {
  const user = db.users.find((record) => record.id === req.user.id);
  if (!user) {
    return sendError(res, 404, 'User not found');
  }
  res.json({ id: user.id, name: user.name, email: user.email });
});

app.get('/', (req, res) => {
  res.json({ message: 'Task manager API is running' });
});

io.on('connection', (socket) => {
  socket.on('join', (userId) => {
    socket.join(userId);
  });
});

app.use((req, res) => {
  sendError(res, 404, 'Resource not found');
});

app.use((err, req, res, next) => {
  console.error(err);
  const status = err.status || 500;
  sendError(res, status, status === 500 ? 'An unexpected server error occurred.' : err.message || 'Server error', err.details || []);
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Task manager server running on http://localhost:${PORT}`);
});
