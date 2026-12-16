CREATE TABLE player (
    player_id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    username VARCHAR(50) NOT NULL UNIQUE,
    email VARCHAR(100) NOT NULL UNIQUE,
    phone CHAR(10),
    age INT CHECK (age IS NULL OR age > 0),
    country VARCHAR(50) DEFAULT 'India',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE team (
    team_id SERIAL PRIMARY KEY,
    team_name VARCHAR(100) NOT NULL UNIQUE,
    captain_id INT REFERENCES player(player_id) ON DELETE SET NULL,
    logo_url VARCHAR(255),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE team_members (
    team_id INT NOT NULL REFERENCES team(team_id) ON DELETE CASCADE,
    player_id INT NOT NULL REFERENCES player(player_id) ON DELETE CASCADE,
    joined_date DATE DEFAULT CURRENT_DATE,
    role VARCHAR(50) DEFAULT 'Member',
    PRIMARY KEY (team_id, player_id)
);

CREATE TABLE sponsor (
    sponsor_id SERIAL PRIMARY KEY,
    sponsor_name VARCHAR(100) NOT NULL,
    industry VARCHAR(100),
    contact_email VARCHAR(100),
    amount NUMERIC(12,2) DEFAULT 0.00
);

CREATE TABLE tournament (
    tournament_id SERIAL PRIMARY KEY,
    tournament_name VARCHAR(150) NOT NULL,
    game_name VARCHAR(100) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    prize_pool NUMERIC(12,2) DEFAULT 0.00,
    sponsor_id INT REFERENCES sponsor(sponsor_id) ON DELETE SET NULL,
    status VARCHAR(20) DEFAULT 'Upcoming'
        CHECK (status IN ('Upcoming', 'Ongoing', 'Completed')),
    CHECK (end_date >= start_date)
);

CREATE TABLE registration (
    reg_id SERIAL PRIMARY KEY,
    team_id INT NOT NULL REFERENCES team(team_id) ON DELETE CASCADE,
    tournament_id INT NOT NULL REFERENCES tournament(tournament_id) ON DELETE CASCADE,
    reg_date DATE DEFAULT CURRENT_DATE,
    status VARCHAR(20) DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Approved', 'Rejected')),
    CONSTRAINT unique_reg UNIQUE (team_id, tournament_id)
);

CREATE TABLE matches (
    match_id SERIAL PRIMARY KEY,
    tournament_id INT NOT NULL REFERENCES tournament(tournament_id) ON DELETE CASCADE,
    team1_id INT NOT NULL REFERENCES team(team_id) ON DELETE CASCADE,
    team2_id INT NOT NULL REFERENCES team(team_id) ON DELETE CASCADE,
    scheduled_at TIMESTAMPTZ NOT NULL,
    venue VARCHAR(100) DEFAULT 'Online',
    round VARCHAR(50) DEFAULT 'Group Stage',
    status VARCHAR(20) DEFAULT 'Scheduled'
        CHECK (status IN ('Scheduled', 'Live', 'Completed')),
    CHECK (team1_id <> team2_id)
);

CREATE TABLE match_result (
    result_id SERIAL PRIMARY KEY,
    match_id INT NOT NULL UNIQUE REFERENCES matches(match_id) ON DELETE CASCADE,
    winner_team_id INT NOT NULL REFERENCES team(team_id) ON DELETE CASCADE,
    loser_team_id INT NOT NULL REFERENCES team(team_id) ON DELETE CASCADE,
    score VARCHAR(20),
    recorded_at TIMESTAMPTZ DEFAULT NOW(),
    CHECK (winner_team_id <> loser_team_id)
);

CREATE TABLE ranking (
    ranking_id SERIAL PRIMARY KEY,
    team_id INT NOT NULL UNIQUE REFERENCES team(team_id) ON DELETE CASCADE,
    tournament_id INT NOT NULL REFERENCES tournament(tournament_id) ON DELETE CASCADE,
    points INT DEFAULT 0,
    wins INT DEFAULT 0,
    losses INT DEFAULT 0,
    rank_position INT DEFAULT 0
);

CREATE TABLE reward (
    reward_id SERIAL PRIMARY KEY,
    team_id INT NOT NULL REFERENCES team(team_id) ON DELETE CASCADE,
    tournament_id INT NOT NULL REFERENCES tournament(tournament_id) ON DELETE CASCADE,
    reward_type VARCHAR(20) DEFAULT 'Participation'
        CHECK (reward_type IN ('Gold', 'Silver', 'Bronze', 'Participation')),
    prize_amount NUMERIC(10,2) DEFAULT 0.00,
    awarded_on DATE
);

INSERT INTO player (name, username, email, phone, age, country) VALUES
('Rahul Sharma', 'rahulOP', 'rahul@gmail.com', '9876543210', 22, 'India'),
('Priya Menon', 'priyaX', 'priya@gmail.com', '9876543211', 20, 'India'),
('Arjun Patel', 'arjun99', 'arjun@gmail.com', '9876543212', 21, 'India'),
('Sneha Rao', 'snehafire', 'sneha@gmail.com', '9876543213', 19, 'India'),
('Vikram Singh', 'vikramGG', 'vikram@gmail.com', '9876543214', 23, 'India'),
('Ananya Das', 'ananyaPro', 'ananya@gmail.com', '9876543215', 20, 'India'),
('Rohan Kapoor', 'rohanK', 'rohan@gmail.com', '9876543216', 24, 'India'),
('Meera Iyer', 'meeraIYR', 'meera@gmail.com', '9876543217', 21, 'India'),
('Karan Malhotra', 'karanM', 'karan@gmail.com', '9876543218', 22, 'India'),
('Divya Nair', 'divyaN', 'divya@gmail.com', '9876543219', 20, 'India');

INSERT INTO team (team_name, captain_id) VALUES
('Phantom Strike', 1),
('Nova Blaze', 3),
('Iron Wolves', 5),
('Shadow Clan', 7),
('Cyber Knights', 9);

INSERT INTO team_members (team_id, player_id, role, joined_date) VALUES
(1, 1, 'Captain', '2026-01-01'), (1, 2, 'Support', '2026-01-01'),
(2, 3, 'Captain', '2026-01-01'), (2, 4, 'Fragger', '2026-01-01'),
(3, 5, 'Captain', '2026-01-01'), (3, 6, 'IGL', '2026-01-01'),
(4, 7, 'Captain', '2026-01-01'), (4, 8, 'Sniper', '2026-01-01'),
(5, 9, 'Captain', '2026-01-01'), (5, 10, 'Support', '2026-01-01');

INSERT INTO sponsor (sponsor_name, industry, contact_email, amount) VALUES
('TechArena', 'Technology', 'contact@techarena.com', 500000.00),
('GameFuel', 'Beverages', 'info@gamefuel.com', 250000.00),
('NeoGear', 'Hardware', 'sponsor@neogear.com', 750000.00);

INSERT INTO tournament
    (tournament_name, game_name, start_date, end_date, prize_pool, sponsor_id, status)
VALUES
('India Clash Championship', 'VALORANT', '2026-03-01', '2026-03-20', 1000000.00, 1, 'Ongoing'),
('South Asia Open Cup', 'BGMI', '2026-04-10', '2026-04-30', 500000.00, 2, 'Upcoming');

INSERT INTO registration (team_id, tournament_id, reg_date, status) VALUES
(1, 1, '2026-02-15', 'Approved'),
(2, 1, '2026-02-16', 'Approved'),
(3, 1, '2026-02-17', 'Approved'),
(4, 1, '2026-02-18', 'Approved'),
(5, 1, '2026-02-19', 'Approved'),
(1, 2, '2026-03-25', 'Pending'),
(2, 2, '2026-03-25', 'Pending');

INSERT INTO matches
    (tournament_id, team1_id, team2_id, scheduled_at, venue, round, status)
VALUES
(1, 1, 2, '2026-03-03 18:00:00+05:30', 'Online Arena', 'Group Stage', 'Completed'),
(1, 3, 4, '2026-03-03 20:00:00+05:30', 'Online Arena', 'Group Stage', 'Completed'),
(1, 5, 1, '2026-03-05 18:00:00+05:30', 'Online Arena', 'Group Stage', 'Completed'),
(1, 2, 3, '2026-03-05 20:00:00+05:30', 'Online Arena', 'Group Stage', 'Completed'),
(1, 4, 5, '2026-03-07 18:00:00+05:30', 'Online Arena', 'Group Stage', 'Completed'),
(1, 1, 3, '2026-03-10 18:00:00+05:30', 'Hyderabad LAN', 'Quarter Final', 'Completed'),
(1, 2, 4, '2026-03-10 20:00:00+05:30', 'Hyderabad LAN', 'Quarter Final', 'Completed'),
(1, 5, 2, '2026-03-12 18:00:00+05:30', 'Hyderabad LAN', 'Semi Final', 'Completed'),
(1, 1, 4, '2026-03-12 20:00:00+05:30', 'Hyderabad LAN', 'Semi Final', 'Scheduled'),
(1, 1, 2, '2026-03-20 18:00:00+05:30', 'Mumbai Grand Arena', 'Final', 'Scheduled');

INSERT INTO ranking (team_id, tournament_id, points, wins, losses, rank_position) VALUES
(1, 1, 9, 3, 0, 1),
(2, 1, 6, 2, 1, 2),
(3, 1, 6, 2, 1, 3),
(4, 1, 0, 0, 3, 5),
(5, 1, 3, 1, 2, 4);

INSERT INTO reward (team_id, tournament_id, reward_type, prize_amount, awarded_on) VALUES
(1, 1, 'Gold', 500000.00, '2026-03-20'),
(2, 1, 'Silver', 300000.00, '2026-03-20'),
(3, 1, 'Bronze', 200000.00, '2026-03-20'),
(5, 1, 'Participation', 10000.00, '2026-03-20');

INSERT INTO match_result (match_id, winner_team_id, loser_team_id, score) VALUES
(1, 1, 2, '13-8'),
(2, 3, 4, '13-10'),
(3, 1, 5, '13-5'),
(4, 3, 2, '13-11'),
(5, 5, 4, '13-9'),
(6, 1, 3, '13-7'),
(7, 2, 4, '13-6'),
(8, 2, 5, '13-4');

CREATE VIEW leaderboard AS
SELECT r.rank_position, t.team_name, r.points, r.wins, r.losses, tn.tournament_name
FROM ranking r
JOIN team t ON r.team_id = t.team_id
JOIN tournament tn ON r.tournament_id = tn.tournament_id
ORDER BY r.points DESC, r.wins DESC;

CREATE VIEW match_schedule AS
SELECT m.match_id, t1.team_name AS team1, t2.team_name AS team2,
       tn.tournament_name, m.scheduled_at, m.venue, m.round, m.status
FROM matches m
JOIN team t1 ON m.team1_id = t1.team_id
JOIN team t2 ON m.team2_id = t2.team_id
JOIN tournament tn ON m.tournament_id = tn.tournament_id
ORDER BY m.scheduled_at;

CREATE VIEW player_team_view AS
SELECT p.player_id, p.name AS player_name, p.username, p.country, t.team_name, tm.role
FROM player p
JOIN team_members tm ON p.player_id = tm.player_id
JOIN team t ON tm.team_id = t.team_id;

CREATE FUNCTION trg_after_match_result() RETURNS trigger AS $$
DECLARE
    v_tournament_id INT;
BEGIN
    UPDATE matches
    SET status = 'Completed'
    WHERE match_id = NEW.match_id
    RETURNING tournament_id INTO v_tournament_id;

    INSERT INTO ranking (team_id, tournament_id, points, wins, losses)
    VALUES (NEW.winner_team_id, v_tournament_id, 3, 1, 0)
    ON CONFLICT (team_id) DO UPDATE
        SET points = ranking.points + 3,
            wins = ranking.wins + 1;

    INSERT INTO ranking (team_id, tournament_id, points, wins, losses)
    VALUES (NEW.loser_team_id, v_tournament_id, 0, 0, 1)
    ON CONFLICT (team_id) DO UPDATE
        SET losses = ranking.losses + 1;

    UPDATE ranking r
    SET rank_position = ordered.pos
    FROM (
        SELECT ranking_id, ROW_NUMBER() OVER (ORDER BY points DESC, wins DESC, losses ASC) AS pos
        FROM ranking
    ) ordered
    WHERE r.ranking_id = ordered.ranking_id;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_update_match_status
AFTER INSERT ON match_result
FOR EACH ROW EXECUTE FUNCTION trg_after_match_result();
