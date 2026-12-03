const { app, BrowserWindow, ipcMain, shell, Menu, dialog } = require('electron');
const fs = require('fs');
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

// ---- sync folder storage (stands in for the Claude account outside claude.ai) ----
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
const cfg = () => { try { return JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch (e) { return {}; } };
const setCfg = c => fs.writeFileSync(cfgPath(), JSON.stringify(c, null, 2));
const syncDir = () => { const d = cfg().syncDir; return d && fs.existsSync(d) ? d : null; };
const inDir = n => { const d = syncDir(); if (!d) throw new Error('No sync folder chosen'); const f = path.join(d, path.basename(String(n))); if (!f.startsWith(d)) throw new Error('bad name'); return f; };
ipcMain.handle('store:dir', () => syncDir());
ipcMain.handle('store:chooseDir', async e => {
  const def = path.join(app.getPath('documents'), 'Partsmith Projects');
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { title: 'Choose where Partsmith saves projects (pick a OneDrive / Google Drive / Dropbox folder to sync)', defaultPath: syncDir() || def, properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  setCfg({ ...cfg(), syncDir: r.filePaths[0] }); return r.filePaths[0];
});
ipcMain.handle('store:read', (e, n) => { try { return fs.readFileSync(inDir(n), 'utf8'); } catch (err) { return null; } });
ipcMain.handle('store:write', (e, n, t) => { const f = inDir(n); fs.writeFileSync(f + '.tmp', t); fs.renameSync(f + '.tmp', f); return true; });
ipcMain.handle('store:remove', (e, n) => { try { fs.unlinkSync(inDir(n)); } catch (err) {} return true; });
ipcMain.handle('store:list', () => { const d = syncDir(); return d ? fs.readdirSync(d).filter(n => n.endsWith('.json')) : []; });

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
