// ============================================================
//  E-SPORTS MANAGEMENT SYSTEM — EXPRESS BACKEND v3.0
//  Added: Nodemailer OTP Email Verification
// ============================================================

const express    = require('express');
const mysql      = require('mysql2/promise');
const cors       = require('cors');
const path       = require('path');
const bcrypt     = require('bcryptjs');
const session    = require('express-session');
const nodemailer = require('nodemailer');
const MySQLStore = require('express-mysql-session')(session);
require('dotenv').config({ quiet: true });

const app  = express();
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT) || 3000;
const OTP_BYPASS = process.env.OTP_BYPASS === 'true' || (!IS_PRODUCTION && process.env.OTP_BYPASS !== 'false');
const DEFAULT_OTP = '123456';
const AUTH_BYPASS = process.env.AUTH_BYPASS === 'true' || (!IS_PRODUCTION && process.env.AUTH_BYPASS !== 'false');
const PAYMENT_BYPASS = process.env.PAYMENT_BYPASS === 'true' || (!IS_PRODUCTION && process.env.PAYMENT_BYPASS !== 'false');

const dbConfig = {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'esports_db',
    ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : undefined,
};
const db = mysql.createPool({
    ...dbConfig,
    waitForConnections: true, connectionLimit: 3
    ,
});
const sessionStore = new MySQLStore({}, db);

app.set('trust proxy', 1);
const allowedOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map(o => o.trim()).filter(Boolean)
    : null;
app.use(cors({ origin: allowedOrigins || (IS_PRODUCTION ? false : true), credentials: true }));
app.use(express.json({ limit: '10mb' }));
const sessionSecret = process.env.SESSION_SECRET || (IS_PRODUCTION ? '' : 'local-development-session-secret');
if (!sessionSecret) throw new Error('SESSION_SECRET must be configured in production');
app.use(session({
    secret: sessionSecret,
    store: sessionStore,
    resave: false, saveUninitialized: false,
    cookie: { secure: IS_PRODUCTION, httpOnly: true, sameSite: IS_PRODUCTION ? 'none' : 'lax', maxAge: 1000 * 60 * 60 * 4 }
}));
app.get('/health', (req, res) => res.status(200).json({ status: 'ok' }));
app.use(express.static(path.join(__dirname, 'public')));

// ── DB ─────────────────────────────────────────────────────
(async () => {
    try { const c = await db.getConnection(); console.log('✅  MySQL connected'); c.release(); }
    catch (e) { console.error('❌  MySQL failed:', e.message); }
})();

// ── NODEMAILER SETUP ────────────────────────────────────────
const transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    }
});

// Generate 6-digit OTP
function generateOTP() {
    return Math.floor(100000 + Math.random() * 900000).toString();
}

// Send OTP email
async function sendOTPEmail(toEmail, name, otp) {
    const mailOptions = {
        from: `"E-Sports Manager" <${process.env.SMTP_USER}>`,
        to: toEmail,
        subject: '🔐 Your OTP for E-Sports Manager Registration',
        html: `
        <div style="font-family:Arial,sans-serif;max-width:500px;margin:0 auto;background:#070b14;color:#e8f4ff;padding:32px;border-radius:12px;border:1px solid rgba(0,245,255,0.2)">
            <h1 style="font-size:24px;color:#00f5ff;letter-spacing:2px;margin-bottom:8px">🎮 E-SPORTS MANAGER</h1>
            <p style="color:#7a9cc4;font-size:13px;margin-bottom:24px">Admin Registration Verification</p>
            <p style="font-size:15px">Hi <strong>${name}</strong>,</p>
            <p style="font-size:14px;color:#7a9cc4">Use the OTP below to verify your email and complete registration:</p>
            <div style="background:#0d1526;border:2px solid #00f5ff;border-radius:10px;padding:24px;text-align:center;margin:24px 0">
                <div style="font-size:42px;font-weight:bold;letter-spacing:12px;color:#00f5ff">${otp}</div>
                <div style="font-size:12px;color:#7a9cc4;margin-top:8px">Valid for 10 minutes only</div>
            </div>
            <p style="font-size:13px;color:#3d5a7a">If you did not request this, please ignore this email.</p>
            <hr style="border-color:rgba(0,245,255,0.1);margin:24px 0">
            <p style="font-size:12px;color:#3d5a7a;text-align:center">E-Sports Management System · DBMS Project</p>
        </div>`
    };
    await transporter.sendMail(mailOptions);
}

// ── HELPERS ─────────────────────────────────────────────────
const sendError = (res, err, code = 500) => { console.error(err); res.status(code).json({ error: err.message || err }); };
const requireAdmin = (req, res, next) => {
    if (AUTH_BYPASS) {
        if (!req.session.adminId) {
            req.session.adminId = -1;
            req.session.adminName = 'Dev Admin';
            req.session.adminRole = 'SuperAdmin';
        }
        return next();
    }
    if (req.session && req.session.adminId) return next();
    res.status(401).json({ error: 'Unauthorized. Please login.' });
};

function pairKey(teamA, teamB) {
    const a = Number(teamA);
    const b = Number(teamB);
    return `${Math.min(a, b)}-${Math.max(a, b)}`;
}

function toLocalDateTimeAt18(dateLike) {
    if (!dateLike) return null;
    const d = new Date(dateLike);
    if (Number.isNaN(d.getTime())) return null;
    d.setHours(18, 0, 0, 0);
    return d;
}

async function autoPromoteScheduledToLive(conn = db) {
    await conn.query(`
        UPDATE Matches
        SET status = 'Live'
        WHERE status = 'Scheduled' AND scheduled_at <= NOW()
    `);
}

async function generateRoundRobinMatchesForTournament(tournamentId, connArg = null) {
    const ownConn = !connArg;
    const conn = connArg || await db.getConnection();

    try {
        if (ownConn) await conn.beginTransaction();

        const [[tournament]] = await conn.query(
            `SELECT tournament_id, tournament_name, DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date
             FROM Tournament
             WHERE tournament_id = ?`,
            [tournamentId]
        );
        if (!tournament) throw new Error('Tournament not found');

        const [teamRows] = await conn.query(
            `SELECT DISTINCT team_id
             FROM Registration
             WHERE tournament_id = ? AND status IN ('Pending', 'Approved')
             ORDER BY team_id`,
            [tournamentId]
        );

        const teamIds = teamRows.map(r => Number(r.team_id));
        const n = teamIds.length;
        const expectedMatches = n < 2 ? 0 : (n * (n - 1)) / 2;

        const [existingRows] = await conn.query(
            `SELECT team1_id, team2_id
             FROM Matches
             WHERE tournament_id = ?`,
            [tournamentId]
        );
        const existingPairSet = new Set(existingRows.map(r => pairKey(r.team1_id, r.team2_id)));

        const allPairs = [];
        for (let i = 0; i < teamIds.length; i++) {
            for (let j = i + 1; j < teamIds.length; j++) {
                allPairs.push({ team1_id: teamIds[i], team2_id: teamIds[j] });
            }
        }

        const missingPairs = allPairs.filter(p => !existingPairSet.has(pairKey(p.team1_id, p.team2_id)));

        let nextScheduledAt = null;
        if (missingPairs.length) {
            const [[maxRow]] = await conn.query(
                'SELECT MAX(scheduled_at) AS max_scheduled_at FROM Matches WHERE tournament_id = ?',
                [tournamentId]
            );

            if (maxRow && maxRow.max_scheduled_at) {
                nextScheduledAt = new Date(maxRow.max_scheduled_at);
                nextScheduledAt.setDate(nextScheduledAt.getDate() + 1);
            } else {
                nextScheduledAt = toLocalDateTimeAt18(`${tournament.start_date}T18:00:00`);
                if (!nextScheduledAt) {
                    nextScheduledAt = new Date();
                    nextScheduledAt.setHours(18, 0, 0, 0);
                }
            }
        }

        let createdMatches = 0;
        for (const pair of missingPairs) {
            await conn.query(
                `INSERT INTO Matches (tournament_id, team1_id, team2_id, scheduled_at, venue, round, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [tournamentId, pair.team1_id, pair.team2_id, nextScheduledAt, 'Online Arena', 'Round Robin', 'Scheduled']
            );
            createdMatches++;
            nextScheduledAt.setDate(nextScheduledAt.getDate() + 1);
        }

        if (ownConn) await conn.commit();

        return {
            tournament_id: Number(tournamentId),
            teams_count: n,
            expected_matches: expectedMatches,
            existing_unique_pairs: existingPairSet.size,
            created_matches: createdMatches,
            skipped_matches: allPairs.length - missingPairs.length
        };
    } catch (err) {
        if (ownConn) await conn.rollback();
        throw err;
    } finally {
        if (ownConn) conn.release();
    }
}

// ============================================================
//  ADMIN AUTH ROUTES
// ============================================================

// STEP 1 — Register: save unverified admin + send OTP (or default OTP in bypass mode)
app.post('/admin/register', async (req, res) => {
    const { name, username, email, password } = req.body;
    if (!name || !username || !email || !password)
        return res.status(400).json({ error: 'All fields are required' });
    if (password.length < 6)
        return res.status(400).json({ error: 'Password must be at least 6 characters' });
    try {
        // Check if username/email already exists
        const [existing] = await db.query(
            'SELECT admin_id FROM Admin WHERE username = ? OR email = ?',
            [username.trim(), email.trim()]
        );
        if (existing.length) {
            return res.status(409).json({ error: 'Username or email already exists' });
        }

        const hash    = await bcrypt.hash(password, 10);
        const otp     = OTP_BYPASS ? DEFAULT_OTP : generateOTP();
        const expires = new Date(Date.now() + (OTP_BYPASS ? 24 * 60 * 60 * 1000 : 10 * 60 * 1000));

        // Insert unverified admin
        const [r] = await db.query(
            `INSERT INTO Admin (name, username, email, password, otp, otp_expires, is_verified)
             VALUES (?, ?, ?, ?, ?, ?, FALSE)`,
            [name.trim(), username.trim(), email.trim(), hash, otp, expires]
        );

        // Send OTP email only when bypass is disabled
        if (!OTP_BYPASS) {
            await sendOTPEmail(email.trim(), name.trim(), otp);
        }

        res.status(201).json({
            message: OTP_BYPASS
                ? `Registration successful. Use default OTP: ${DEFAULT_OTP}`
                : 'OTP sent to your email. Please verify to complete registration.',
            admin_id: r.insertId,
            email: email.trim(),
            otp: OTP_BYPASS ? DEFAULT_OTP : undefined
        });
    } catch (err) {
        if (err.code === 'ER_DUP_ENTRY')
            return res.status(409).json({ error: 'Username or email already exists' });
        sendError(res, err);
    }
});

// STEP 2 — Verify OTP
app.post('/admin/verify-otp', async (req, res) => {
    const { email, otp } = req.body;
    if (!email || !otp) return res.status(400).json({ error: 'Email and OTP required' });
    try {
        const [rows] = await db.query(
            'SELECT * FROM Admin WHERE email = ? AND is_verified = FALSE',
            [email.trim()]
        );
        if (!rows.length) return res.status(404).json({ error: 'Account not found or already verified' });

        const admin = rows[0];

        // Check expiry
        if (new Date() > new Date(admin.otp_expires)) {
            return res.status(400).json({ error: 'OTP has expired. Please register again.' });
        }

        // Check OTP
        if (admin.otp !== otp.trim()) {
            return res.status(400).json({ error: 'Incorrect OTP. Please try again.' });
        }

        // Mark as verified
        await db.query(
            'UPDATE Admin SET is_verified = TRUE, otp = NULL, otp_expires = NULL WHERE email = ?',
            [email.trim()]
        );

        res.json({ message: 'Email verified successfully! You can now login.' });
    } catch (err) { sendError(res, err); }
});

// STEP 3 — Resend OTP (or reset default OTP in bypass mode)
app.post('/admin/resend-otp', async (req, res) => {
    const { email } = req.body;
    if (!email) return res.status(400).json({ error: 'Email required' });
    try {
        const [rows] = await db.query(
            'SELECT * FROM Admin WHERE email = ? AND is_verified = FALSE', [email.trim()]
        );
        if (!rows.length) return res.status(404).json({ error: 'Account not found or already verified' });

        const otp     = OTP_BYPASS ? DEFAULT_OTP : generateOTP();
        const expires = new Date(Date.now() + (OTP_BYPASS ? 24 * 60 * 60 * 1000 : 10 * 60 * 1000));

        await db.query(
            'UPDATE Admin SET otp = ?, otp_expires = ? WHERE email = ?',
            [otp, expires, email.trim()]
        );
        if (!OTP_BYPASS) {
            await sendOTPEmail(email.trim(), rows[0].name, otp);
        }
        res.json({
            message: OTP_BYPASS
                ? `OTP reset. Use default OTP: ${DEFAULT_OTP}`
                : 'New OTP sent to your email.',
            otp: OTP_BYPASS ? DEFAULT_OTP : undefined
        });
    } catch (err) { sendError(res, err); }
});

// LOGIN — only verified admins
app.post('/admin/login', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
    try {
        const [rows] = await db.query(
            'SELECT * FROM Admin WHERE username = ? AND is_active = TRUE', [username.trim()]
        );
        if (!rows.length) return res.status(401).json({ error: 'Invalid username or password' });
        const admin = rows[0];

        // Check if verified
        if (!admin.is_verified) {
            return res.status(403).json({
                error: 'Email not verified. Please check your email for OTP.',
                needs_verification: true,
                email: admin.email
            });
        }

        const isMatch = await bcrypt.compare(password, admin.password);
        if (!isMatch) return res.status(401).json({ error: 'Invalid username or password' });

        req.session.adminId   = admin.admin_id;
        req.session.adminName = admin.name;
        req.session.adminRole = admin.role;

        res.json({ message: 'Login successful', admin_id: admin.admin_id, name: admin.name, username: admin.username, role: admin.role });
    } catch (err) { sendError(res, err); }
});

app.post('/admin/logout', (req, res) => {
    req.session.destroy(err => {
        if (err) return sendError(res, err);
        res.json({ message: 'Logged out' });
    });
});

app.get('/admin/me', (req, res) => {
    if (req.session && req.session.adminId)
        return res.json({ logged_in: true, admin_id: req.session.adminId, name: req.session.adminName, role: req.session.adminRole });
    res.status(401).json({ logged_in: false });
});

app.get('/admin/list', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query(
            'SELECT admin_id, name, username, email, role, is_active, is_verified, created_at FROM Admin ORDER BY created_at DESC'
        );
        res.json(rows);
    } catch (err) { sendError(res, err); }
});

// ── POSITION API ────────────────────────────────────────────
app.get('/api/position', async (req, res) => {
    const q = (req.query.query || '').trim();
    if (!q) return res.status(400).json({ error: 'Query parameter required' });
    try {
        const [teams] = await db.query(`
            SELECT DISTINCT t.team_id, t.team_name FROM Team t
            LEFT JOIN Team_Members tm ON t.team_id = tm.team_id
            LEFT JOIN Player p ON tm.player_id = p.player_id
            WHERE t.team_name LIKE ? OR p.name LIKE ? OR p.username LIKE ?
        `, [`%${q}%`, `%${q}%`, `%${q}%`]);
        if (!teams.length) return res.json({ found: false, message: 'No team or player found' });
        const results = [];
        for (const team of teams) {
            const [ranking]       = await db.query(`SELECT r.rank_position, r.points, r.wins, r.losses, tn.tournament_name, tn.game_name, tn.status AS tourn_status FROM Ranking r JOIN Tournament tn ON r.tournament_id = tn.tournament_id WHERE r.team_id = ? ORDER BY r.points DESC`, [team.team_id]);
            const [recentMatches] = await db.query(`SELECT m.round, m.scheduled_at, m.status, t1.team_name AS team1, t2.team_name AS team2, mr.score, tw.team_name AS winner, tn.tournament_name FROM Matches m JOIN Team t1 ON m.team1_id = t1.team_id JOIN Team t2 ON m.team2_id = t2.team_id JOIN Tournament tn ON m.tournament_id = tn.tournament_id LEFT JOIN Match_Result mr ON m.match_id = mr.match_id LEFT JOIN Team tw ON mr.winner_team_id = tw.team_id WHERE (m.team1_id = ? OR m.team2_id = ?) AND m.status = 'Completed' ORDER BY m.scheduled_at DESC LIMIT 3`, [team.team_id, team.team_id]);
            const [nextMatch]     = await db.query(`SELECT m.round, m.scheduled_at, m.venue, tn.tournament_name, CASE WHEN m.team1_id = ? THEN t2.team_name ELSE t1.team_name END AS opponent FROM Matches m JOIN Team t1 ON m.team1_id = t1.team_id JOIN Team t2 ON m.team2_id = t2.team_id JOIN Tournament tn ON m.tournament_id = tn.tournament_id WHERE (m.team1_id = ? OR m.team2_id = ?) AND m.status IN ('Scheduled','Live') ORDER BY m.scheduled_at ASC LIMIT 1`, [team.team_id, team.team_id, team.team_id]);
            const [members]       = await db.query(`SELECT p.name, p.username, p.country, tm.role FROM Player p JOIN Team_Members tm ON p.player_id = tm.player_id WHERE tm.team_id = ?`, [team.team_id]);
            const [rewards]       = await db.query(`SELECT rw.reward_type, rw.prize_amount, tn.tournament_name FROM Reward rw JOIN Tournament tn ON rw.tournament_id = tn.tournament_id WHERE rw.team_id = ?`, [team.team_id]);
            results.push({ found: true, team_id: team.team_id, team_name: team.team_name, ranking, members, recent_matches: recentMatches, next_match: nextMatch[0] || null, rewards });
        }
        res.json({ found: true, results });
    } catch (err) { sendError(res, err); }
});

// ── PLAYERS ─────────────────────────────────────────────────
app.get('/api/players', async (req, res) => {
    try {
        const [rows] = await db.query(`SELECT p.*, t.team_name, tm.role FROM Player p LEFT JOIN Team_Members tm ON p.player_id = tm.player_id LEFT JOIN Team t ON tm.team_id = t.team_id ORDER BY p.player_id`);
        res.json(rows);
    } catch (err) { sendError(res, err); }
});
app.get('/api/players/:id', async (req, res) => {
    try {
        const [rows] = await db.query(`SELECT p.*, t.team_name, tm.role FROM Player p LEFT JOIN Team_Members tm ON p.player_id = tm.player_id LEFT JOIN Team t ON tm.team_id = t.team_id WHERE p.player_id = ?`, [req.params.id]);
        if (!rows.length) return res.status(404).json({ error: 'Player not found' });
        res.json(rows[0]);
    } catch (err) { sendError(res, err); }
});
app.post('/api/players', requireAdmin, async (req, res) => {
    const { name, username, email, phone, age, country } = req.body;
    if (!name || !username || !email) return res.status(400).json({ error: 'name, username, email required' });
    try {
        const [r] = await db.query(`INSERT INTO Player (name, username, email, phone, age, country) VALUES (?, ?, ?, ?, ?, ?)`, [name, username, email, phone || null, age || null, country || 'India']);
        res.status(201).json({ message: 'Player added', player_id: r.insertId });
    } catch (err) { sendError(res, err); }
});
app.delete('/api/players/:id', requireAdmin, async (req, res) => {
    try { await db.query('DELETE FROM Player WHERE player_id = ?', [req.params.id]); res.json({ message: 'Player deleted' }); }
    catch (err) { sendError(res, err); }
});

// ── TEAMS ────────────────────────────────────────────────────
app.get('/api/teams', async (req, res) => {
    try {
        const [rows] = await db.query(`SELECT t.*, p.name AS captain_name, COUNT(DISTINCT tm.player_id) AS member_count FROM Team t LEFT JOIN Player p ON t.captain_id = p.player_id LEFT JOIN Team_Members tm ON t.team_id = tm.team_id GROUP BY t.team_id ORDER BY t.team_id`);
        res.json(rows);
    } catch (err) { sendError(res, err); }
});
app.get('/api/teams/:id/members', async (req, res) => {
    try {
        const [rows] = await db.query(`SELECT p.player_id, p.name, p.username, p.country, tm.role, tm.joined_date FROM Player p JOIN Team_Members tm ON p.player_id = tm.player_id WHERE tm.team_id = ?`, [req.params.id]);
        res.json(rows);
    } catch (err) { sendError(res, err); }
});
app.post('/api/teams', requireAdmin, async (req, res) => {
    const { team_name, captain_id, logo_url } = req.body;
    if (!team_name) return res.status(400).json({ error: 'team_name required' });
    try {
        const [r] = await db.query('INSERT INTO Team (team_name, captain_id, logo_url) VALUES (?, ?, ?)', [team_name, captain_id || null, logo_url || null]);
        if (captain_id) await db.query("INSERT IGNORE INTO Team_Members (team_id, player_id, role) VALUES (?, ?, 'Captain')", [r.insertId, captain_id]);
        res.status(201).json({ message: 'Team created', team_id: r.insertId });
    } catch (err) { sendError(res, err); }
});
app.put('/api/teams/:id', requireAdmin, async (req, res) => {
    const { team_name, logo_url, captain_id } = req.body;
    if (!team_name) return res.status(400).json({ error: 'team_name required' });
    try {
        await db.query('UPDATE Team SET team_name = ?, logo_url = ?, captain_id = ? WHERE team_id = ?', [team_name, logo_url || null, captain_id || null, req.params.id]);
        res.json({ message: 'Team updated' });
    } catch (err) { sendError(res, err); }
});
app.put('/api/teams/:id/logo', requireAdmin, async (req, res) => {
    const { logo_url } = req.body;
    try {
        await db.query('UPDATE Team SET logo_url = ? WHERE team_id = ?', [logo_url || null, req.params.id]);
        res.json({ message: 'Logo updated' });
    } catch (err) { sendError(res, err); }
});
app.delete('/api/teams/:id', requireAdmin, async (req, res) => {
    try { await db.query('DELETE FROM Team WHERE team_id = ?', [req.params.id]); res.json({ message: 'Team deleted' }); }
    catch (err) { sendError(res, err); }
});
app.post('/api/teams/:id/members', requireAdmin, async (req, res) => {
    const { player_id, role } = req.body;
    if (!player_id) return res.status(400).json({ error: 'player_id required' });
    try {
        await db.query('INSERT INTO Team_Members (team_id, player_id, role) VALUES (?, ?, ?)', [req.params.id, player_id, role || 'Member']);
        res.status(201).json({ message: 'Player added to team' });
    } catch (err) { sendError(res, err); }
});
app.delete('/api/teams/:id/members/:playerId', requireAdmin, async (req, res) => {
    try {
        await db.query('DELETE FROM Team_Members WHERE team_id = ? AND player_id = ?', [req.params.id, req.params.playerId]);
        res.json({ message: 'Member removed' });
    } catch (err) { sendError(res, err); }
});

// ── TOURNAMENTS ──────────────────────────────────────────────
app.get('/api/tournaments', async (req, res) => {
    try {
        await autoPromoteScheduledToLive();
        const [rows] = await db.query(`
            SELECT
                tn.*,
                s.sponsor_name,
                COALESCE(reg.team_count, 0) AS team_count,
                COALESCE(mt.match_count, 0) AS match_count,
                CAST(COALESCE(mt.completed_match_count, 0) AS UNSIGNED) AS completed_match_count,
                CAST(CASE
                    WHEN COALESCE(reg.team_count, 0) < 2 THEN 0
                    ELSE (COALESCE(reg.team_count, 0) * (COALESCE(reg.team_count, 0) - 1)) / 2
                END AS UNSIGNED) AS expected_match_count,
                nm.next_match_at
            FROM Tournament tn
            LEFT JOIN Sponsor s ON tn.sponsor_id = s.sponsor_id
            LEFT JOIN (
                SELECT tournament_id, COUNT(DISTINCT team_id) AS team_count
                FROM Registration
                WHERE status IN ('Pending', 'Approved')
                GROUP BY tournament_id
            ) reg ON reg.tournament_id = tn.tournament_id
            LEFT JOIN (
                SELECT
                    tournament_id,
                    COUNT(*) AS match_count,
                    CAST(SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS UNSIGNED) AS completed_match_count
                FROM Matches
                GROUP BY tournament_id
            ) mt ON mt.tournament_id = tn.tournament_id
            LEFT JOIN (
                SELECT tournament_id, MIN(scheduled_at) AS next_match_at
                FROM Matches
                WHERE status IN ('Scheduled', 'Live') AND scheduled_at >= NOW()
                GROUP BY tournament_id
            ) nm ON nm.tournament_id = tn.tournament_id
            ORDER BY tn.start_date DESC
        `);
        res.json(rows);
    } catch (err) { sendError(res, err); }
});
app.post('/api/tournaments', requireAdmin, async (req, res) => {
    const { tournament_name, game_name, start_date, end_date, prize_pool, sponsor_id } = req.body;
    if (!tournament_name || !game_name || !start_date || !end_date) return res.status(400).json({ error: 'Required fields missing' });
    try {
        const [r] = await db.query(`INSERT INTO Tournament (tournament_name, game_name, start_date, end_date, prize_pool, sponsor_id) VALUES (?, ?, ?, ?, ?, ?)`, [tournament_name, game_name, start_date, end_date, prize_pool || 0, sponsor_id || null]);
        res.status(201).json({ message: 'Tournament created', tournament_id: r.insertId });
    } catch (err) { sendError(res, err); }
});

app.get('/api/tournaments/:id', async (req, res) => {
    const tournamentId = Number(req.params.id);
    if (!tournamentId) return res.status(400).json({ error: 'Invalid tournament id' });
    try {
        const [[row]] = await db.query(
            `SELECT
                tn.tournament_id,
                tn.tournament_name,
                tn.game_name,
                tn.status,
                tn.start_date,
                tn.end_date,
                tn.prize_pool,
                s.sponsor_name,
                COALESCE(reg.team_count, 0) AS team_count,
                COALESCE(mt.match_count, 0) AS match_count,
                CAST(COALESCE(mt.completed_match_count, 0) AS UNSIGNED) AS completed_match_count
             FROM Tournament tn
             LEFT JOIN Sponsor s ON tn.sponsor_id = s.sponsor_id
             LEFT JOIN (
                SELECT tournament_id, COUNT(DISTINCT team_id) AS team_count
                FROM Registration
                GROUP BY tournament_id
             ) reg ON reg.tournament_id = tn.tournament_id
             LEFT JOIN (
                SELECT
                    tournament_id,
                    COUNT(*) AS match_count,
                    SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) AS completed_match_count
                FROM Matches
                GROUP BY tournament_id
             ) mt ON mt.tournament_id = tn.tournament_id
             WHERE tn.tournament_id = ?`,
            [tournamentId]
        );

        if (!row) return res.status(404).json({ error: 'Tournament not found' });
        row.team_count = Number(row.team_count || 0);
        row.match_count = Number(row.match_count || 0);
        row.completed_match_count = Number(row.completed_match_count || 0);
        res.json(row);
    } catch (err) { sendError(res, err); }
});

app.get('/api/tournaments/:id/teams', async (req, res) => {
    const tournamentId = Number(req.params.id);
    if (!tournamentId) return res.status(400).json({ error: 'Invalid tournament id' });
    try {
        const [rows] = await db.query(
            `SELECT
                r.team_id,
                t.team_name,
                cap.name AS captain_name,
                COUNT(DISTINCT tm.player_id) AS member_count,
                r.reg_date,
                r.status AS registration_status
             FROM Registration r
             JOIN Team t ON r.team_id = t.team_id
             LEFT JOIN Player cap ON t.captain_id = cap.player_id
             LEFT JOIN Team_Members tm ON t.team_id = tm.team_id
             WHERE r.tournament_id = ?
             GROUP BY r.reg_id, r.team_id, t.team_name, cap.name, r.reg_date, r.status
             ORDER BY r.reg_date ASC, t.team_name ASC`,
            [tournamentId]
        );
        res.json(rows);
    } catch (err) { sendError(res, err); }
});

app.get('/api/tournaments/:id/matches', async (req, res) => {
    const tournamentId = Number(req.params.id);
    if (!tournamentId) return res.status(400).json({ error: 'Invalid tournament id' });
    try {
        const [rows] = await db.query(
            `SELECT
                m.match_id,
                t1.team_name AS team1_name,
                t2.team_name AS team2_name,
                m.scheduled_at,
                m.venue,
                m.round,
                m.status,
                tw.team_name AS winner_name,
                mr.score
             FROM Matches m
             JOIN Team t1 ON m.team1_id = t1.team_id
             JOIN Team t2 ON m.team2_id = t2.team_id
             LEFT JOIN Match_Result mr ON m.match_id = mr.match_id
             LEFT JOIN Team tw ON mr.winner_team_id = tw.team_id
             WHERE m.tournament_id = ?
             ORDER BY m.scheduled_at ASC, m.match_id ASC`,
            [tournamentId]
        );
        res.json(rows);
    } catch (err) { sendError(res, err); }
});

app.get('/api/tournaments/:id/detail', async (req, res) => {
    const tournamentId = Number(req.params.id);
    if (!tournamentId) return res.status(400).json({ error: 'Invalid tournament id' });
    try {
        await autoPromoteScheduledToLive();

        const [[tournament]] = await db.query(
            `SELECT tn.*, s.sponsor_name
             FROM Tournament tn
             LEFT JOIN Sponsor s ON tn.sponsor_id = s.sponsor_id
             WHERE tn.tournament_id = ?`,
            [tournamentId]
        );
        if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

        const [registrations] = await db.query(
            `SELECT
                r.reg_id, r.team_id, r.tournament_id, r.reg_date, r.status,
                t.team_name
             FROM Registration r
             JOIN Team t ON r.team_id = t.team_id
             WHERE r.tournament_id = ?
             ORDER BY
                CASE r.status
                    WHEN 'Approved' THEN 1
                    WHEN 'Pending' THEN 2
                    ELSE 3
                END,
                t.team_name`,
            [tournamentId]
        );

        const [matches] = await db.query(
            `SELECT
                m.match_id, m.tournament_id, m.team1_id, m.team2_id, m.scheduled_at, m.venue, m.round, m.status,
                t1.team_name AS team1_name,
                t2.team_name AS team2_name,
                mr.score,
                tw.team_name AS winner_name
             FROM Matches m
             JOIN Team t1 ON m.team1_id = t1.team_id
             JOIN Team t2 ON m.team2_id = t2.team_id
             LEFT JOIN Match_Result mr ON m.match_id = mr.match_id
             LEFT JOIN Team tw ON mr.winner_team_id = tw.team_id
             WHERE m.tournament_id = ?
             ORDER BY m.scheduled_at ASC, m.match_id ASC`,
            [tournamentId]
        );

        const activeRegs = registrations.filter(r => r.status === 'Pending' || r.status === 'Approved');
        const teamCount = activeRegs.length;
        const expectedMatches = teamCount < 2 ? 0 : (teamCount * (teamCount - 1)) / 2;
        const completedMatches = matches.filter(m => m.status === 'Completed').length;

        res.json({
            tournament,
            registrations,
            matches,
            stats: {
                registered_teams: teamCount,
                completed_matches: completedMatches,
                total_matches_expected: expectedMatches,
                total_matches_created: matches.length
            }
        });
    } catch (err) { sendError(res, err); }
});

app.post('/api/tournaments/:id/generate-matches', requireAdmin, async (req, res) => {
    const tournamentId = Number(req.params.id);
    if (!tournamentId) return res.status(400).json({ error: 'Invalid tournament id' });
    try {
        const summary = await generateRoundRobinMatchesForTournament(tournamentId);
        res.json({
            message: 'Round robin generation completed.',
            ...summary
        });
    } catch (err) { sendError(res, err); }
});

app.post('/api/tournaments/:id/register', requireAdmin, async (req, res) => {
    const { team_id } = req.body;
    const tournamentId = Number(req.params.id);
    if (!tournamentId) return res.status(400).json({ error: 'Invalid tournament id' });
    if (!team_id) return res.status(400).json({ error: 'team_id required' });

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query(`INSERT INTO Registration (team_id, tournament_id) VALUES (?, ?)`, [team_id, tournamentId]);
        const generation = await generateRoundRobinMatchesForTournament(tournamentId, conn);
        await conn.commit();

        res.status(201).json({
            message: 'Team registered',
            generation
        });
    } catch (err) {
        await conn.rollback();
        if (err.code === 'ER_DUP_ENTRY') {
            return res.status(409).json({ error: 'Team is already registered in this tournament' });
        }
        sendError(res, err);
    } finally {
        conn.release();
    }
});

// ── MATCHES ──────────────────────────────────────────────────
app.get('/api/matches', async (req, res) => {
    try {
        await autoPromoteScheduledToLive();
        const [rows] = await db.query(`SELECT m.*, t1.team_name AS team1_name, t2.team_name AS team2_name, tn.tournament_name, mr.score, tw.team_name AS winner_name FROM Matches m JOIN Team t1 ON m.team1_id = t1.team_id JOIN Team t2 ON m.team2_id = t2.team_id JOIN Tournament tn ON m.tournament_id = tn.tournament_id LEFT JOIN Match_Result mr ON m.match_id = mr.match_id LEFT JOIN Team tw ON mr.winner_team_id = tw.team_id ORDER BY m.scheduled_at DESC`);
        res.json(rows);
    } catch (err) { sendError(res, err); }
});
app.post('/api/matches', requireAdmin, async (req, res) => {
    const { tournament_id, team1_id, team2_id, scheduled_at, venue, round } = req.body;
    if (!tournament_id || !team1_id || !team2_id || !scheduled_at) return res.status(400).json({ error: 'Required fields missing' });
    try {
        const [r] = await db.query(`INSERT INTO Matches (tournament_id, team1_id, team2_id, scheduled_at, venue, round) VALUES (?, ?, ?, ?, ?, ?)`, [tournament_id, team1_id, team2_id, scheduled_at, venue || 'Online', round || 'Group Stage']);
        res.status(201).json({ message: 'Match scheduled', match_id: r.insertId });
    } catch (err) { sendError(res, err); }
});
app.post('/api/matches/:id/result', requireAdmin, async (req, res) => {
    const { winner_team_id, loser_team_id, score } = req.body;
    if (!winner_team_id || !loser_team_id) return res.status(400).json({ error: 'winner and loser required' });
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        await conn.query(`INSERT INTO Match_Result (match_id, winner_team_id, loser_team_id, score) VALUES (?, ?, ?, ?)`, [req.params.id, winner_team_id, loser_team_id, score || null]);
        await conn.commit();
        res.status(201).json({ message: 'Result recorded.' });
    } catch (err) { await conn.rollback(); sendError(res, err); }
    finally { conn.release(); }
});

app.patch('/api/matches/:id/status', requireAdmin, async (req, res) => {
    const matchId = Number(req.params.id);
    const { status } = req.body || {};
    if (!matchId) return res.status(400).json({ error: 'Invalid match id' });
    if (status !== 'Live') return res.status(400).json({ error: 'Only status "Live" is supported' });

    try {
        const [[match]] = await db.query(
            `SELECT match_id, scheduled_at, status
             FROM Matches
             WHERE match_id = ?`,
            [matchId]
        );

        if (!match) return res.status(404).json({ error: 'Match not found' });
        if (match.status !== 'Scheduled') {
            return res.status(400).json({ error: 'Only Scheduled matches can be moved to Live' });
        }
        if (new Date(match.scheduled_at).getTime() > Date.now()) {
            return res.status(400).json({ error: 'Match cannot go live before scheduled time' });
        }

        await db.query(
            `UPDATE Matches
             SET status = 'Live'
             WHERE match_id = ?`,
            [matchId]
        );

        const [[updated]] = await db.query(
            `SELECT m.*, t1.team_name AS team1_name, t2.team_name AS team2_name, tn.tournament_name
             FROM Matches m
             JOIN Team t1 ON m.team1_id = t1.team_id
             JOIN Team t2 ON m.team2_id = t2.team_id
             JOIN Tournament tn ON m.tournament_id = tn.tournament_id
             WHERE m.match_id = ?`,
            [matchId]
        );

        res.json({ message: 'Match moved to Live', match: updated });
    } catch (err) { sendError(res, err); }
});

// ── LEADERBOARD, SPONSORS, REWARDS, STATS ───────────────────
app.get('/api/leaderboard', async (req, res) => {
    try { const [r] = await db.query('SELECT * FROM leaderboard'); res.json(r); } catch (err) { sendError(res, err); }
});
app.get('/api/sponsors', async (req, res) => {
    try { const [r] = await db.query('SELECT * FROM Sponsor ORDER BY amount DESC'); res.json(r); } catch (err) { sendError(res, err); }
});
app.post('/api/sponsors', requireAdmin, async (req, res) => {
    const { sponsor_name, industry, contact_email, amount } = req.body;
    if (!sponsor_name) return res.status(400).json({ error: 'sponsor_name required' });
    try {
        const [r] = await db.query('INSERT INTO Sponsor (sponsor_name, industry, contact_email, amount) VALUES (?, ?, ?, ?)', [sponsor_name, industry || null, contact_email || null, amount || 0]);
        res.status(201).json({ message: 'Sponsor added', sponsor_id: r.insertId });
    } catch (err) { sendError(res, err); }
});
app.get('/api/rewards', async (req, res) => {
    try {
        const [r] = await db.query(`SELECT rw.*, t.team_name, tn.tournament_name FROM Reward rw JOIN Team t ON rw.team_id = t.team_id JOIN Tournament tn ON rw.tournament_id = tn.tournament_id ORDER BY rw.prize_amount DESC`);
        res.json(r);
    } catch (err) { sendError(res, err); }
});
app.get('/api/stats', async (req, res) => {
    try {
        const [[{ total_players }]]     = await db.query('SELECT COUNT(*) AS total_players FROM Player');
        const [[{ total_teams }]]       = await db.query('SELECT COUNT(*) AS total_teams FROM Team');
        const [[{ total_tournaments }]] = await db.query('SELECT COUNT(*) AS total_tournaments FROM Tournament');
        const [[{ total_matches }]]     = await db.query('SELECT COUNT(*) AS total_matches FROM Matches');
        const [[{ prize_pool }]]        = await db.query('SELECT SUM(prize_pool) AS prize_pool FROM Tournament');
        const [[{ total_admins }]]      = await db.query('SELECT COUNT(*) AS total_admins FROM Admin');
        res.json({ total_players, total_teams, total_tournaments, total_matches, prize_pool, total_admins });
    } catch (err) { sendError(res, err); }
});


// ── RAZORPAY PAYMENT ────────────────────────────────────────
const Razorpay = require('razorpay');
const crypto   = require('crypto');
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID || '';
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET || '';

const razorpay = RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET ? new Razorpay({
    key_id:     RAZORPAY_KEY_ID,
    key_secret: RAZORPAY_KEY_SECRET
}) : null;

// Create Razorpay order
app.post('/api/payment/create-order', requireAdmin, async (req, res) => {
    const { amount, team_name } = req.body;
    const parsedAmount = Number(amount);
    if (!parsedAmount || parsedAmount <= 0 || !team_name) {
        return res.status(400).json({ error: 'Valid amount and team_name required' });
    }
    try {
        if (PAYMENT_BYPASS) {
            const mockOrderId = `order_dev_${Date.now()}`;
            await db.query(
                `INSERT INTO Payment (razorpay_order_id, team_name, amount, status, paid_by)
                 VALUES (?, ?, ?, 'Success', ?)`,
                [mockOrderId, team_name, parsedAmount, req.session.adminName || 'Dev Admin']
            );
            return res.json({
                order_id: mockOrderId,
                amount: Math.round(parsedAmount * 100),
                currency: 'INR',
                key_id: RAZORPAY_KEY_ID,
                mock: true,
                message: 'Payment bypass enabled (dev mode).'
            });
        }

        if (!razorpay) {
            return res.status(503).json({ error: 'Razorpay credentials are not configured' });
        }

        const options = {
            amount:   Math.round(parsedAmount * 100),   // paise
            currency: 'INR',
            receipt:  `team_${Date.now()}`,
            notes:    { team_name }
        };
        const order = await razorpay.orders.create(options);

        // Save pending payment
        await db.query(
            `INSERT INTO Payment (razorpay_order_id, team_name, amount, status, paid_by)
             VALUES (?, ?, ?, 'Pending', ?)`,
            [order.id, team_name, parsedAmount, req.session.adminName || 'Admin']
        );

        res.json({ order_id: order.id, amount: order.amount, currency: order.currency, key_id: RAZORPAY_KEY_ID });
    } catch (err) { sendError(res, err); }
});

// Verify payment signature
app.post('/api/payment/verify', requireAdmin, async (req, res) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    try {
        if (PAYMENT_BYPASS) {
            await db.query(
                `UPDATE Payment
                 SET status = 'Success', razorpay_payment_id = COALESCE(razorpay_payment_id, ?)
                 WHERE razorpay_order_id = ?`,
                [razorpay_payment_id || `pay_dev_${Date.now()}`, razorpay_order_id]
            );
            return res.json({ verified: true, message: 'Payment bypass verification success (dev mode).', mock: true });
        }

        if (!razorpay) {
            return res.status(503).json({ error: 'Razorpay credentials are not configured' });
        }

        const body      = razorpay_order_id + '|' + razorpay_payment_id;
        const expected  = crypto.createHmac('sha256', RAZORPAY_KEY_SECRET)
                                .update(body).digest('hex');
        const isValid   = expected === razorpay_signature;

        await db.query(
            `UPDATE Payment SET status = ?, razorpay_payment_id = ? WHERE razorpay_order_id = ?`,
            [isValid ? 'Success' : 'Failed', razorpay_payment_id, razorpay_order_id]
        );

        if (isValid) {
            res.json({ verified: true, message: 'Payment successful!' });
        } else {
            res.status(400).json({ verified: false, message: 'Payment verification failed.' });
        }
    } catch (err) { sendError(res, err); }
});

// Get all payments
app.get('/api/payments', requireAdmin, async (req, res) => {
    try {
        const [rows] = await db.query('SELECT * FROM Payment ORDER BY created_at DESC');
        res.json(rows);
    } catch (err) { sendError(res, err); }
});


// ── START ────────────────────────────────────────────────────
app.listen(PORT, () => {
    console.log(`\n🎮  E-Sports Server v3.0 → http://localhost:${PORT}`);
    console.log(`🔐  Admin Login         → http://localhost:${PORT}/admin-login.html`);
    console.log(`📧  Email Verification  → ENABLED via Nodemailer`);
    console.log(`✅  MySQL + Gmail ready`);
});