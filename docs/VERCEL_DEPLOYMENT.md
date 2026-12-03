# VMN Free Hosting Guide (GitHub + Vercel + Free Backend)

## Architecture Note
- **Frontend (`frontend/`)**: Hosted **free on Vercel** via `vercel.json` (Vite React SPA, HTTPS enabled automatically, required for WebRTC camera/mic and Web Bluetooth).
- **Backend (`backend/`)**: Uses **Socket.IO persistent WebSockets** for real-time WebRTC signaling and presence, which standard Vercel Serverless Functions do not support. Host `backend/` on a **free-tier Node host** (e.g., Render.com using `render.yaml`, Railway, or Fly.io) + **MongoDB Atlas M0 (Free 512 MB)**.

---

## Step 1: Push to GitHub
`.gitignore` already excludes `.env`, `**/.env`, `**/.vapid-keys.json`, `node_modules/`, `dist/`, and `data/`.
```bash
git init
git add .
git commit -m "Initial VMN commit with Universal Bluetooth & Vercel config"
git branch -M main
git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
git push -u origin main
```

## Step 2: Deploy Backend (Free Tier — Render + MongoDB Atlas M0)
1. Create a free **MongoDB Atlas M0** cluster and copy the `MONGODB_URI` connection string.
2. On **Render.com**, click **New -> Blueprint** and select your GitHub repo (it reads `render.yaml` automatically), OR create a Web Service with Root Directory `backend`, Build `npm install && npm run build`, Start `npm start`.
3. Set `MONGODB_URI` (and optionally `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` generated via `npx web-push generate-vapid-keys`).
4. Set `CORS_ORIGIN` to include your Vercel URL (e.g., `https://your-app.vercel.app,https://*.vercel.app,capacitor://localhost`).
5. Verify `https://<your-backend>.onrender.com/api/health` returns `{"status":"ok","database":"connected"}`.

## Step 3: Deploy Frontend on Vercel (Free)
1. Go to **Vercel -> Add New Project -> Import** your GitHub repository.
2. Vercel automatically reads root `vercel.json` (`cd frontend && npm run build`, output `frontend/dist`).
3. Add Environment Variables in Vercel:
   - `VITE_API_URL` = `https://<your-backend>.onrender.com`
   - `VITE_SOCKET_URL` = `https://<your-backend>.onrender.com`
4. Click **Deploy**. All API calls, Socket.IO signaling, WebRTC, and Web Bluetooth will work dynamically over HTTPS.

