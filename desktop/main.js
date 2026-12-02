const { app, BrowserWindow, ipcMain, shell, Menu } = require('electron');
const path = require('path');
const cc = require('./claude-code');

function createWindow() {
  const win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600, backgroundColor: '#1e1e1e', title: 'Partsmith',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'app', 'index.html'));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && (i.key === 'F12' || (i.control && i.shift && i.key.toLowerCase() === 'i'))) win.webContents.toggleDevTools(); });
}

ipcMain.handle('cc:check', () => cc.check());
ipcMain.handle('cc:saveImage', (e, name, bytes) => cc.saveImage(name, bytes));
ipcMain.handle('cc:ask', (e, req) => cc.ask(req, t => { if (!e.sender.isDestroyed()) e.sender.send('cc:text', req.id, t); }));
ipcMain.on('cc:cancel', (e, id) => cc.cancel(id));

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
