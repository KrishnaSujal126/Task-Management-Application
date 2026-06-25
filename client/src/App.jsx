import { useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';

const API_URL = 'http://localhost:4000';

const initialForm = { title: '', description: '', dueDate: '', status: 'pending' };

function getStoredToken() {
  return localStorage.getItem('taskAppToken');
}

function getStoredUser() {
  const raw = localStorage.getItem('taskAppUser');
  return raw ? JSON.parse(raw) : null;
}

function App() {
  const [user, setUser] = useState(getStoredUser());
  const [token, setToken] = useState(getStoredToken());
  const [tasks, setTasks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [authMode, setAuthMode] = useState('login');
  const [authForm, setAuthForm] = useState({ name: '', email: '', password: '' });
  const [taskForm, setTaskForm] = useState(initialForm);
  const [editingId, setEditingId] = useState(null);
  const [error, setError] = useState('');
  const [details, setDetails] = useState([]);

  const socket = useMemo(() => {
    if (!user) return null;
    const socketClient = io(API_URL);
    socketClient.emit('join', user.id);
    return socketClient;
  }, [user]);

  useEffect(() => {
    if (!token) return;
    fetchTasks();
  }, [token]);

  useEffect(() => {
    if (!socket) return;
    socket.on('task:update', ({ type, task }) => {
      setTasks((current) => {
        if (type === 'created') return [...current, task];
        if (type === 'updated') return current.map((item) => (item.id === task.id ? task : item));
        if (type === 'deleted') return current.filter((item) => item.id !== task.id);
        return current;
      });
    });
    return () => {
      socket.disconnect();
    };
  }, [socket]);

  const authHeaders = useMemo(() => {
    return token ? { Authorization: `Bearer ${token}` } : {};
  }, [token]);

  async function parseErrorResponse(response) {
    let payload = null;
    try {
      payload = await response.json();
    } catch (parseError) {
      return { message: response.statusText || 'Unknown error', details: [] };
    }
    if (payload && payload.message) {
      return { message: payload.message, details: payload.details || [] };
    }
    return { message: 'Unexpected server response', details: [] };
  }

  function renderErrorMessage() {
    if (!error) return null;
    return (
      <div className="error-message">
        <p>{error}</p>
        {details.length > 0 && (
          <ul>
            {details.map((detail, index) => (
              <li key={index}>{detail}</li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  async function fetchTasks() {
    setLoading(true);
    setDetails([]);
    try {
      const response = await fetch(`${API_URL}/tasks`, {
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        }
      });
      if (!response.ok) {
        const { message, details } = await parseErrorResponse(response);
        throw Object.assign(new Error(message), { details });
      }
      const data = await response.json();
      setTasks(data);
    } catch (err) {
      setError(err.message || 'Failed to load tasks');
      setDetails(err.details || []);
    } finally {
      setLoading(false);
    }
  }

  function validateAuthForm() {
    const errors = [];
    if (authMode === 'register' && !authForm.name.trim()) {
      errors.push('Name is required.');
    }
    if (!authForm.email.trim()) {
      errors.push('Email is required.');
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(authForm.email.trim())) {
      errors.push('Enter a valid email address.');
    }
    if (!authForm.password) {
      errors.push('Password is required.');
    } else if (authForm.password.length < 8) {
      errors.push('Password must have at least 8 characters.');
    }
    return errors;
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    const validationErrors = validateAuthForm();
    if (validationErrors.length) {
      setError('Please fix the highlighted fields.');
      setDetails(validationErrors);
      return;
    }
    setError('');
    setDetails([]);
    const url = `${API_URL}/auth/${authMode}`;
    const body = JSON.stringify({
      name: authMode === 'register' ? authForm.name.trim() : undefined,
      email: authForm.email.trim(),
      password: authForm.password
    });
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body
      });
      if (!response.ok) {
        const { message, details } = await parseErrorResponse(response);
        throw Object.assign(new Error(message), { details });
      }
      const data = await response.json();
      localStorage.setItem('taskAppToken', data.token);
      localStorage.setItem('taskAppUser', JSON.stringify(data.user));
      setToken(data.token);
      setUser(data.user);
      setAuthForm({ name: '', email: '', password: '' });
    } catch (err) {
      setError(err.message || 'Authentication failed');
      setDetails(err.details || []);
    }
  }

  function validateTaskForm() {
    const errors = [];
    if (!taskForm.title.trim()) {
      errors.push('Task title is required.');
    }
    if (taskForm.dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(taskForm.dueDate)) {
      errors.push('Due date must be a valid YYYY-MM-DD date.');
    }
    return errors;
  }

  async function handleTaskSubmit(event) {
    event.preventDefault();
    const validationErrors = validateTaskForm();
    if (validationErrors.length) {
      setError('Please fix the highlighted fields.');
      setDetails(validationErrors);
      return;
    }
    setError('');
    setDetails([]);
    try {
      const method = editingId ? 'PUT' : 'POST';
      const url = editingId ? `${API_URL}/tasks/${editingId}` : `${API_URL}/tasks`;
      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        },
        body: JSON.stringify(taskForm)
      });
      if (!response.ok) {
        const { message, details } = await parseErrorResponse(response);
        throw Object.assign(new Error(message), { details });
      }
      const data = await response.json();
      if (!editingId) {
        setTasks((current) => [...current, data]);
      } else {
        setTasks((current) => current.map((item) => (item.id === data.id ? data : item)));
      }
      setTaskForm(initialForm);
      setEditingId(null);
    } catch (err) {
      setError(err.message || 'Could not save task');
      setDetails(err.details || []);
    }
  }

  async function handleDelete(taskId) {
    setError('');
    setDetails([]);
    try {
      const response = await fetch(`${API_URL}/tasks/${taskId}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders
        }
      });
      if (!response.ok) {
        const { message, details } = await parseErrorResponse(response);
        throw Object.assign(new Error(message), { details });
      }
      setTasks((current) => current.filter((task) => task.id !== taskId));
    } catch (err) {
      setError(err.message || 'Delete failed');
      setDetails(err.details || []);
    }
  }

  function startEdit(task) {
    setTaskForm({
      title: task.title,
      description: task.description,
      dueDate: task.dueDate || '',
      status: task.status
    });
    setEditingId(task.id);
  }

  function logout() {
    localStorage.removeItem('taskAppToken');
    localStorage.removeItem('taskAppUser');
    setToken(null);
    setUser(null);
    setTasks([]);
  }

  if (!user) {
    return (
      <div className="page-shell">
        <div className="auth-card">
          <h1>{authMode === 'login' ? 'Sign In' : 'Create Account'}</h1>
          <form onSubmit={handleAuthSubmit}>
            {authMode === 'register' && (
              <label>
                Name
                <input
                  value={authForm.name}
                  onChange={(e) => setAuthForm({ ...authForm, name: e.target.value })}
                  placeholder="Your name"
                />
              </label>
            )}
            <label>
              Email
              <input
                type="email"
                value={authForm.email}
                onChange={(e) => setAuthForm({ ...authForm, email: e.target.value })}
                placeholder="you@example.com"
              />
            </label>
            <label>
              Password
              <input
                type="password"
                value={authForm.password}
                onChange={(e) => setAuthForm({ ...authForm, password: e.target.value })}
                placeholder="Password"
              />
            </label>
            {renderErrorMessage()}
            <button type="submit">{authMode === 'login' ? 'Login' : 'Register'}</button>
          </form>
          <button className="secondary" onClick={() => setAuthMode(authMode === 'login' ? 'register' : 'login')}>
            {authMode === 'login' ? 'Need an account?' : 'Already have an account?'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="page-shell">
      <header className="topbar">
        <div>
          <h1>Task Manager</h1>
          <p>Manage tasks, track progress, and stay organized.</p>
        </div>
        <div className="profile-panel">
          <span>{user.name}</span>
          <button className="secondary" onClick={logout}>Logout</button>
        </div>
      </header>

      <main className="content-grid">
        <section className="task-panel">
          <div className="panel-header">
            <h2>{editingId ? 'Edit Task' : 'New Task'}</h2>
          </div>
          <form onSubmit={handleTaskSubmit} className="task-form">
            <label>
              Title
              <input
                value={taskForm.title}
                onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })}
                placeholder="Task title"
              />
            </label>
            <label>
              Description
              <textarea
                value={taskForm.description}
                onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })}
                placeholder="Task details"
              />
            </label>
            <label>
              Due date
              <input
                type="date"
                value={taskForm.dueDate}
                onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })}
              />
            </label>
            <label>
              Status
              <select value={taskForm.status} onChange={(e) => setTaskForm({ ...taskForm, status: e.target.value })}>
                <option value="pending">Pending</option>
                <option value="in-progress">In Progress</option>
                <option value="completed">Completed</option>
              </select>
            </label>
            {renderErrorMessage()}
            <div className="form-actions">
              <button type="submit">{editingId ? 'Save Task' : 'Add Task'}</button>
              {editingId && <button type="button" className="secondary" onClick={() => { setTaskForm(initialForm); setEditingId(null); }}>Cancel</button>}
            </div>
          </form>
        </section>

        <section className="task-panel">
          <div className="panel-header">
            <h2>My Tasks</h2>
            <span>{loading ? 'Loading...' : `${tasks.length} tasks`}</span>
          </div>
          <div className="task-list">
            {tasks.length === 0 && <p>No tasks yet. Create one to get started.</p>}
            {tasks.map((task) => (
              <article key={task.id} className={`task-card ${task.status}`}>
                <div className="task-meta">
                  <h3>{task.title}</h3>
                  <span>{task.status.replace('-', ' ')}</span>
                </div>
                {task.dueDate && <p className="due-date">Due: {new Date(task.dueDate).toLocaleDateString()}</p>}
                {task.description && <p>{task.description}</p>}
                <div className="task-actions">
                  <button onClick={() => startEdit(task)}>Edit</button>
                  <button className="danger" onClick={() => handleDelete(task.id)}>Delete</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

export default App;
