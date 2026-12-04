# Run the power plant dashboard in VS Code

## Requirements

- Node.js 24
- pnpm
- PostgreSQL 16 (the API needs a database)

## Install and configure

Open this project folder in VS Code, then run these commands in its terminal:

```powershell
corepack enable
pnpm install --frozen-lockfile
Copy-Item .env.example .env
```

Edit `.env` and set `DATABASE_URL` to your PostgreSQL database. The example file
uses the local database name `power_dashboard`; create that database first, or
change the URL to match your existing database.

If pnpm reports that it blocked the `esbuild` install script, run
`pnpm approve-builds`, approve `esbuild`, and then rerun `pnpm install
--frozen-lockfile`. The workspace already lists esbuild as an allowed build
dependency.

## Prepare the database and start the app

```powershell
pnpm --filter @workspace/db push
pnpm --filter @workspace/api-server seed:power-dashboard
pnpm dev
```

Open <http://localhost:5173>. The Vite development server forwards `/api`
requests to the API on port 5000. `pnpm dev` starts both services and watches
their source files.

The dashboard's readings are simulated demo data; this setup does not connect
the app to a plant SCADA or PLC system.

## Build for production

```powershell
pnpm build
```
