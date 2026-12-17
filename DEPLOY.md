# Use Bulk Messenger from your phone (online, laptop can be off)

The app runs on an always-on cloud server. You open it from any browser. These steps use **Railway** (a hosting site). It needs a paid plan (about 5 dollars a month and a card), because the free plan puts apps to sleep and Chrome needs memory.

> Read this first. Online means your contact list and messages are stored on the hosting company's server, not only on your laptop. Use a **spare WhatsApp number**, a **long random API key**, and use the Erase buttons on the Privacy page when a campaign is over. WhatsApp can also be stricter with logins from a data centre, so keep the daily limit low. For serious use, the official WhatsApp Cloud API is the safer way.

## Before you start
1. Push this project to your GitHub repo (it now has a `Dockerfile`).
2. Make a random key (PowerShell) and keep it in a note:
   `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 32 | ForEach-Object {[char]$_})`

## Steps
1. Go to railway.com and sign up with GitHub. Choose the **Hobby** plan.
2. **New Project** > **Deploy from GitHub repo** > pick `bulk-whatsapp-messenger`. Railway finds the `Dockerfile` and builds it.
3. Open the service, go to **Variables** and add:
   - `API_KEY` = your random key
   - `PROVIDER` = `mock` (you start in Demo mode and switch to Real inside the app)
   - `TIMEZONE` = `Asia/Kolkata`
4. Add a **Volume** to the service and set the mount path to `/data`. This keeps your WhatsApp login and data when the server restarts. Without it, you scan the QR code again after every restart.
5. Service > **Settings** > **Networking** > **Generate Domain**. You get an address like `https://something.up.railway.app`.
6. Open that address on your phone or laptop. Enter your API key.
7. Go to **Connection**, press **Real mode**, wait for the QR code (up to 3 minutes the first time) and scan it from WhatsApp > Linked devices.
8. On your phone use "Add to Home Screen" so it opens like an app.

## Safety on the internet
- The address is public. The API key is the only lock, so use the long random one. After 15 wrong tries an address is blocked for 15 minutes.
- Do not tick "Remember on this device" on a phone other people use. Auto-lock stays on.
- Never share the address together with the key.
- When you are finished for a while, open the Privacy page and erase imports and history. To stop paying, pause or delete the service in Railway.
- The Privacy page now tells the truth: it no longer says "reachable only from this computer".

## If something goes wrong
- **Build fails:** open the build log in Railway and send me the last 20 lines.
- **No QR code:** wait 3 minutes, then press Connect on the Connection page. If it still fails, restart the service.
- **QR code every day:** the Volume is missing or not mounted at `/data`.
- **Out of memory / crashing:** Chrome needs about 1 GB. Check the service's memory in Railway.
