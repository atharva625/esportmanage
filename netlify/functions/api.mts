import type { Config } from "@netlify/functions";
import { getDatabase } from "@netlify/database";

const db = getDatabase();

type Body = Record<string, unknown>;
type DbClient = Awaited<ReturnType<typeof db.pool.connect>>;
type Handler = (params: string[], body: Body) => Promise<Response>;

class HttpError extends Error {
    constructor(public status: number, message: string) {
        super(message);
    }
}

const json = (data: unknown, status = 200) => Response.json(data, { status });
const query = async (text: string, params: unknown[] = []) =>
    (await db.pool.query(text, params)).rows;

function toId(value: unknown): number | null {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
}

function requireId(value: unknown, label: string): number {
    const id = toId(value);
    if (!id) throw new HttpError(400, `Invalid ${label}`);
    return id;
}

function requiredText(body: Body, key: string): string {
    const value = body[key];
    if (typeof value !== "string" || !value.trim()) {
        throw new HttpError(400, `${key} required`);
    }
    return value.trim();
}

async function inTransaction<T>(work: (client: DbClient) => Promise<T>): Promise<T> {
    const client = await db.pool.connect();
    try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

async function generateRoundRobin(client: DbClient, tournamentId: number) {
    const run = async (text: string, params: unknown[] = []) =>
        (await client.query(text, params)).rows;
    const [tournament] = await run(
        "SELECT start_date::text AS start_date FROM tournament WHERE tournament_id = $1",
        [tournamentId],
    );
    if (!tournament) throw new HttpError(404, "Tournament not found");

    const registrations = await run(
        `SELECT DISTINCT team_id
         FROM registration
         WHERE tournament_id = $1 AND status IN ('Pending', 'Approved')
         ORDER BY team_id`,
        [tournamentId],
    );
    const teamIds = registrations.map((row) => Number(row.team_id));
    const existingRows = await run(
        "SELECT team1_id, team2_id FROM matches WHERE tournament_id = $1",
        [tournamentId],
    );
    const pairKey = (a: number, b: number) => [a, b].sort((x, y) => x - y).join("-");
    const existing = new Set(
        existingRows.map((row) => pairKey(Number(row.team1_id), Number(row.team2_id))),
    );

    const missing: [number, number][] = [];
    for (let i = 0; i < teamIds.length; i++) {
        for (let j = i + 1; j < teamIds.length; j++) {
            if (!existing.has(pairKey(teamIds[i], teamIds[j]))) {
                missing.push([teamIds[i], teamIds[j]]);
            }
        }
    }

    if (missing.length) {
        const [latest] = await run(
            "SELECT MAX(scheduled_at) AS max_at FROM matches WHERE tournament_id = $1",
            [tournamentId],
        );
        const next = latest.max_at
            ? new Date(latest.max_at)
            : new Date(`${tournament.start_date}T18:00:00+05:30`);
        if (latest.max_at) next.setUTCDate(next.getUTCDate() + 1);

        for (const [team1, team2] of missing) {
            await run(
                `INSERT INTO matches
                    (tournament_id, team1_id, team2_id, scheduled_at, venue, round, status)
                 VALUES ($1, $2, $3, $4, 'Online Arena', 'Round Robin', 'Scheduled')`,
                [tournamentId, team1, team2, next.toISOString()],
            );
            next.setUTCDate(next.getUTCDate() + 1);
        }
    }

    return {
        tournament_id: tournamentId,
        teams_count: teamIds.length,
        expected_matches: Math.max(0, (teamIds.length * (teamIds.length - 1)) / 2),
        created_matches: missing.length,
    };
}

const matchSelect = `
    SELECT m.*, t1.team_name AS team1_name, t2.team_name AS team2_name,
           tn.tournament_name, mr.score, winner.team_name AS winner_name
    FROM matches m
    JOIN team t1 ON m.team1_id = t1.team_id
    JOIN team t2 ON m.team2_id = t2.team_id
    JOIN tournament tn ON m.tournament_id = tn.tournament_id
    LEFT JOIN match_result mr ON m.match_id = mr.match_id
    LEFT JOIN team winner ON mr.winner_team_id = winner.team_id`;

const playerSelect = `
    SELECT p.*, t.team_name, tm.role
    FROM player p
    LEFT JOIN team_members tm ON p.player_id = tm.player_id
    LEFT JOIN team t ON tm.team_id = t.team_id`;

const routes: [string, RegExp, Handler][] = [
    ["GET", /^\/stats$/, async () => {
        const [stats] = await query(`
            SELECT
                (SELECT COUNT(*)::int FROM player) AS total_players,
                (SELECT COUNT(*)::int FROM team) AS total_teams,
                (SELECT COUNT(*)::int FROM tournament) AS total_tournaments,
                (SELECT COUNT(*)::int FROM matches) AS total_matches,
                (SELECT COALESCE(SUM(prize_pool), 0) FROM tournament) AS prize_pool,
                0::int AS total_admins`);
        return json(stats);
    }],

    ["GET", /^\/players$/, async () =>
        json(await query(`${playerSelect} ORDER BY p.player_id`))],
    ["GET", /^\/players\/(\d+)$/, async ([id]) => {
        const [player] = await query(`${playerSelect} WHERE p.player_id = $1`, [id]);
        if (!player) throw new HttpError(404, "Player not found");
        return json(player);
    }],
    ["POST", /^\/players$/, async (_, body) => {
        const name = requiredText(body, "name");
        const username = requiredText(body, "username");
        const email = requiredText(body, "email");
        const [player] = await query(
            `INSERT INTO player (name, username, email, phone, age, country)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING player_id`,
            [
                name,
                username,
                email,
                body.phone || null,
                body.age ? Number(body.age) : null,
                body.country || "India",
            ],
        );
        return json({ message: "Player added", player_id: player.player_id }, 201);
    }],
    ["DELETE", /^\/players\/(\d+)$/, async ([id]) => {
        await query("DELETE FROM player WHERE player_id = $1", [id]);
        return json({ message: "Player deleted" });
    }],

    ["GET", /^\/teams$/, async () => json(await query(`
        SELECT t.*, p.name AS captain_name, COUNT(DISTINCT tm.player_id)::int AS member_count
        FROM team t
        LEFT JOIN player p ON t.captain_id = p.player_id
        LEFT JOIN team_members tm ON t.team_id = tm.team_id
        GROUP BY t.team_id, p.name
        ORDER BY t.team_id`))],
    ["GET", /^\/teams\/(\d+)\/members$/, async ([id]) => json(await query(`
        SELECT p.player_id, p.name, p.username, p.country, tm.role, tm.joined_date
        FROM player p
        JOIN team_members tm ON p.player_id = tm.player_id
        WHERE tm.team_id = $1`, [id]))],
    ["POST", /^\/teams$/, async (_, body) => {
        const teamName = requiredText(body, "team_name");
        const captainId = toId(body.captain_id);
        const teamId = await inTransaction(async (client) => {
            const result = await client.query(
                `INSERT INTO team (team_name, captain_id, logo_url)
                 VALUES ($1, $2, $3) RETURNING team_id`,
                [teamName, captainId, body.logo_url || null],
            );
            const id = result.rows[0].team_id;
            if (captainId) {
                await client.query(
                    `INSERT INTO team_members (team_id, player_id, role)
                     VALUES ($1, $2, 'Captain') ON CONFLICT DO NOTHING`,
                    [id, captainId],
                );
            }
            return id;
        });
        return json({ message: "Team created", team_id: teamId }, 201);
    }],
    ["PUT", /^\/teams\/(\d+)$/, async ([id], body) => {
        await query(
            `UPDATE team SET team_name = $1, logo_url = $2, captain_id = $3
             WHERE team_id = $4`,
            [requiredText(body, "team_name"), body.logo_url || null, toId(body.captain_id), id],
        );
        return json({ message: "Team updated" });
    }],
    ["DELETE", /^\/teams\/(\d+)$/, async ([id]) => {
        await query("DELETE FROM team WHERE team_id = $1", [id]);
        return json({ message: "Team deleted" });
    }],
    ["POST", /^\/teams\/(\d+)\/members$/, async ([id], body) => {
        const playerId = requireId(body.player_id, "player_id");
        await query(
            `INSERT INTO team_members (team_id, player_id, role)
             VALUES ($1, $2, $3)`,
            [id, playerId, body.role || "Member"],
        );
        return json({ message: "Player added to team" }, 201);
    }],
    ["DELETE", /^\/teams\/(\d+)\/members\/(\d+)$/, async ([id, playerId]) => {
        await query(
            "DELETE FROM team_members WHERE team_id = $1 AND player_id = $2",
            [id, playerId],
        );
        return json({ message: "Member removed" });
    }],

    ["GET", /^\/tournaments$/, async () => {
        await query(
            `UPDATE matches SET status = 'Live'
             WHERE status = 'Scheduled' AND scheduled_at <= NOW()`,
        );
        return json(await query(`
            SELECT tn.*, sponsor.sponsor_name,
                (SELECT COUNT(DISTINCT team_id)::int FROM registration r
                 WHERE r.tournament_id = tn.tournament_id
                   AND r.status IN ('Pending', 'Approved')) AS team_count,
                (SELECT COUNT(*)::int FROM matches m
                 WHERE m.tournament_id = tn.tournament_id) AS match_count,
                (SELECT COUNT(*)::int FROM matches m
                 WHERE m.tournament_id = tn.tournament_id
                   AND m.status = 'Completed') AS completed_match_count,
                (SELECT MIN(scheduled_at) FROM matches m
                 WHERE m.tournament_id = tn.tournament_id
                   AND m.status IN ('Scheduled', 'Live')
                   AND m.scheduled_at >= NOW()) AS next_match_at
            FROM tournament tn
            LEFT JOIN sponsor ON tn.sponsor_id = sponsor.sponsor_id
            ORDER BY tn.start_date DESC`));
    }],
    ["POST", /^\/tournaments$/, async (_, body) => {
        const name = requiredText(body, "tournament_name");
        const game = requiredText(body, "game_name");
        const startDate = requiredText(body, "start_date");
        const endDate = requiredText(body, "end_date");
        if (endDate < startDate) {
            throw new HttpError(400, "End date must be on or after the start date");
        }
        const [tournament] = await query(
            `INSERT INTO tournament
                (tournament_name, game_name, start_date, end_date, prize_pool, sponsor_id)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING tournament_id`,
            [
                name, game, startDate, endDate, Number(body.prize_pool) || 0,
                toId(body.sponsor_id),
            ],
        );
        return json({ message: "Tournament created", tournament_id: tournament.tournament_id }, 201);
    }],
    ["GET", /^\/tournaments\/(\d+)\/teams$/, async ([id]) => json(await query(`
        SELECT r.team_id, t.team_name, captain.name AS captain_name,
               (SELECT COUNT(*)::int FROM team_members tm WHERE tm.team_id = t.team_id) AS member_count,
               r.reg_date, r.status AS registration_status
        FROM registration r
        JOIN team t ON r.team_id = t.team_id
        LEFT JOIN player captain ON t.captain_id = captain.player_id
        WHERE r.tournament_id = $1
        ORDER BY r.reg_date, t.team_name`, [id]))],
    ["GET", /^\/tournaments\/(\d+)\/matches$/, async ([id]) =>
        json(await query(`${matchSelect} WHERE m.tournament_id = $1 ORDER BY m.scheduled_at, m.match_id`, [id]))],
    ["POST", /^\/tournaments\/(\d+)\/generate-matches$/, async ([id]) => {
        const summary = await inTransaction((client) => generateRoundRobin(client, Number(id)));
        return json({ message: "Round robin generation completed.", ...summary });
    }],
    ["POST", /^\/tournaments\/(\d+)\/register$/, async ([id], body) => {
        const teamId = requireId(body.team_id, "team_id");
        const generation = await inTransaction(async (client) => {
            await client.query(
                "INSERT INTO registration (team_id, tournament_id) VALUES ($1, $2)",
                [teamId, id],
            );
            return generateRoundRobin(client, Number(id));
        });
        return json({ message: "Team registered", generation }, 201);
    }],

    ["GET", /^\/matches$/, async () => {
        await query(
            `UPDATE matches SET status = 'Live'
             WHERE status = 'Scheduled' AND scheduled_at <= NOW()`,
        );
        return json(await query(`${matchSelect} ORDER BY m.scheduled_at DESC`));
    }],
    ["POST", /^\/matches$/, async (_, body) => {
        const tournamentId = requireId(body.tournament_id, "tournament_id");
        const team1Id = requireId(body.team1_id, "team1_id");
        const team2Id = requireId(body.team2_id, "team2_id");
        if (team1Id === team2Id) throw new HttpError(400, "Teams must be different");
        if (typeof body.scheduled_at !== "string" || Number.isNaN(Date.parse(body.scheduled_at))) {
            throw new HttpError(400, "Valid scheduled_at required");
        }
        const [match] = await query(
            `INSERT INTO matches
                (tournament_id, team1_id, team2_id, scheduled_at, venue, round)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING match_id`,
            [
                tournamentId, team1Id, team2Id, body.scheduled_at,
                body.venue || "Online", body.round || "Group Stage",
            ],
        );
        return json({ message: "Match scheduled", match_id: match.match_id }, 201);
    }],
    ["POST", /^\/matches\/(\d+)\/result$/, async ([id], body) => {
        const winnerId = requireId(body.winner_team_id, "winner_team_id");
        const loserId = requireId(body.loser_team_id, "loser_team_id");
        if (winnerId === loserId) throw new HttpError(400, "Winner and loser must differ");
        const [match] = await query(
            "SELECT team1_id, team2_id FROM matches WHERE match_id = $1",
            [id],
        );
        if (!match) throw new HttpError(404, "Match not found");
        const teams = [Number(match.team1_id), Number(match.team2_id)];
        if (!teams.includes(winnerId) || !teams.includes(loserId)) {
            throw new HttpError(400, "Winner and loser must be the teams playing this match");
        }
        await query(
            `INSERT INTO match_result (match_id, winner_team_id, loser_team_id, score)
             VALUES ($1, $2, $3, $4)`,
            [id, winnerId, loserId, body.score || null],
        );
        return json({ message: "Result recorded." }, 201);
    }],

    ["GET", /^\/leaderboard$/, async () => json(await query("SELECT * FROM leaderboard"))],
    ["GET", /^\/sponsors$/, async () =>
        json(await query("SELECT * FROM sponsor ORDER BY amount DESC"))],
    ["POST", /^\/sponsors$/, async (_, body) => {
        const name = requiredText(body, "sponsor_name");
        const [sponsor] = await query(
            `INSERT INTO sponsor (sponsor_name, industry, contact_email, amount)
             VALUES ($1, $2, $3, $4) RETURNING sponsor_id`,
            [name, body.industry || null, body.contact_email || null, Number(body.amount) || 0],
        );
        return json({ message: "Sponsor added", sponsor_id: sponsor.sponsor_id }, 201);
    }],
    ["GET", /^\/rewards$/, async () => json(await query(`
        SELECT reward.*, team.team_name, tournament.tournament_name
        FROM reward
        JOIN team ON reward.team_id = team.team_id
        JOIN tournament ON reward.tournament_id = tournament.tournament_id
        ORDER BY reward.prize_amount DESC`))],
];

const databaseErrors: Record<string, [number, string]> = {
    "23505": [409, "A record with these details already exists"],
    "23503": [400, "Referenced record does not exist"],
    "23514": [400, "Value is not allowed"],
    "22P02": [400, "Invalid input value"],
    "22007": [400, "Invalid date or time"],
    "22008": [400, "Invalid date or time"],
};

function errorCode(error: unknown): string | undefined {
    if (typeof error === "object" && error !== null && "code" in error) {
        const code = error.code;
        return typeof code === "string" ? code : undefined;
    }
    return undefined;
}

export default async (request: Request): Promise<Response> => {
    const path = new URL(request.url).pathname.replace(/^\/api/, "").replace(/\/+$/, "") || "/";
    const pathMatches = routes.filter(([, pattern]) => pattern.test(path));
    const route = pathMatches.find(([method]) => method === request.method);
    if (!route) {
        return pathMatches.length
            ? json({ error: "Method not allowed" }, 405)
            : json({ error: "Not found" }, 404);
    }

    try {
        let body: Body = {};
        if (request.method !== "GET" && request.method !== "DELETE") {
            try {
                const parsed: unknown = await request.json();
                if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
                    throw new HttpError(400, "Request body must be a JSON object");
                }
                body = parsed as Body;
            } catch (error) {
                if (error instanceof HttpError) throw error;
                throw new HttpError(400, "Invalid JSON body");
            }
        }
        const params = path.match(route[1])!.slice(1);
        return await route[2](params, body);
    } catch (error) {
        if (error instanceof HttpError) return json({ error: error.message }, error.status);

        const code = errorCode(error);
        const known = code ? databaseErrors[code] : undefined;
        if (known) {
            const message = code === "23505" ? (() => {
                const constraint = typeof error === "object" && error !== null && "constraint" in error
                    ? String(error.constraint)
                    : "";
                if (constraint === "unique_reg") return "Team is already registered in this tournament";
                if (constraint === "match_result_match_id_key") return "A result has already been recorded for this match";
                if (constraint === "team_members_pkey") return "Player is already in this team";
                return known[1];
            })() : known[1];
            return json({ error: message }, known[0]);
        }

        console.error(error);
        return json({ error: "Something went wrong" }, 500);
    }
};

export const config: Config = { path: "/api/*" };
