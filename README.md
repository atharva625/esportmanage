# E-Sports Management System

Manage players, teams, tournaments, matches, rankings, sponsors, and rewards.

## Deploy to Netlify

The Netlify version serves the frontend from `public/`, exposes its API through `netlify/functions/api.mts`, and stores data in Netlify Database (PostgreSQL). See [DEPLOYMENT.md](./DEPLOYMENT.md) for deployment steps and plan requirements.

Deploy through a Git-connected Netlify site or the Netlify CLI. Manual drag-and-drop deploys only static files and do not deploy the API or database migrations.

## Local MySQL version

The original Express/MySQL application remains available for local DBMS demonstrations:

1. Create a fresh local database and import both schemas once:
   ```sh
   mysql -u root -p -e "CREATE DATABASE IF NOT EXISTS esports_db;"
   mysql -u root -p esports_db < schema.sql
   mysql -u root -p esports_db < schema_addon.sql
   ```
2. Copy `.env.example` to `.env` and set your MySQL credentials.
3. Run `npm install`, then `npm start`.
4. Open `http://localhost:3000`.

The local server serves the same static pages from `public/`. Do not re-import the schema into a database that contains data; the seed statements are intended for a fresh database.

## Project layout

- `public/` — dashboard and management pages, shared JavaScript, and styles
- `netlify/functions/api.mts` — API routes for Netlify
- `netlify/database/migrations/` — PostgreSQL schema, seed data, views, and match-result trigger
- `server.js`, `schema.sql`, `schema_addon.sql` — original local Express/MySQL implementation
# e-sportmanage
# esportmanage
# esportmanage
