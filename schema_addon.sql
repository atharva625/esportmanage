CREATE TABLE IF NOT EXISTS Admin (
    admin_id    INT AUTO_INCREMENT PRIMARY KEY,
    name        VARCHAR(100) NOT NULL,
    username    VARCHAR(50)  NOT NULL UNIQUE,
    email       VARCHAR(100) NOT NULL UNIQUE,
    password    VARCHAR(255) NOT NULL,
    role        ENUM('SuperAdmin','Organizer') DEFAULT 'Organizer',
    is_active   BOOLEAN DEFAULT TRUE,
    is_verified BOOLEAN DEFAULT FALSE,
    otp         VARCHAR(6),
    otp_expires DATETIME,
    created_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS Payment (
    payment_id          INT AUTO_INCREMENT PRIMARY KEY,
    razorpay_order_id   VARCHAR(100) NOT NULL UNIQUE,
    razorpay_payment_id VARCHAR(100),
    team_name           VARCHAR(100) NOT NULL,
    amount              DECIMAL(10,2) NOT NULL,
    status              ENUM('Pending','Success','Failed') DEFAULT 'Pending',
    paid_by             VARCHAR(100),
    created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);