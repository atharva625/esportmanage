# Deploying to Netlify

The Netlify deployment serves the pages in `public/`, routes `/api/*` to a Netlify Function, and uses Netlify Database (PostgreSQL). The original Express/MySQL files remain available for local DBMS reference.

## Deploy

1. Push this project folder to a GitHub repository.
2. In Netlify, choose **Add new site → Import an existing project** and connect that repository. Do not use manual drag-and-drop: it does not deploy the API function or apply database migrations.
3. Ensure the site is eligible for Netlify Database. Netlify Database is available on credit-based plans and usage can consume credits.
4. Deploy. Netlify provisions the database and applies `netlify/database/migrations/` automatically. The build settings are in `netlify.toml`; no build command or application environment variables are required.
5. Open the deploy URL and check `/api/stats`, `/teams.html`, and the dashboard.

Deploy Previews use isolated database branches. The schema migration seeds demo data; the first production deploy starts with that data.

## Local Netlify development

Install the Netlify CLI (Node.js 20.12.2 or newer), link the local project to your Netlify site, then run:

```sh
netlify database init
netlify dev
```

Open `http://localhost:8888`. The existing Express/MySQL app can still be run separately with `npm start` after configuring `.env`.

## Access and credentials

The demo API currently allows unauthenticated edits and deletes. Use only disposable demo data until authentication and authorization are added. Do not store sensitive or real user data in this deployment.
