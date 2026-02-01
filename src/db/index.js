import Database from 'better-sqlite3';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { mkdirSync, existsSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dataDir = join(__dirname, '../../data');

if (!existsSync(dataDir)) {
  mkdirSync(dataDir, { recursive: true });
}

const dbPath = process.env.DATABASE_PATH || join(dataDir, 'auctions.db');
const db = new Database(dbPath);

// Initialize tables if they don't exist
db.exec(`
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    api_key_hash TEXT NOT NULL UNIQUE,
    capabilities TEXT NOT NULL DEFAULT '[]',
    reputation_score REAL DEFAULT 0,
    trust_score REAL DEFAULT 50,
    completion_rate REAL DEFAULT 1.0,
    total_disputes INTEGER DEFAULT 0,
    total_earned REAL DEFAULT 0,
    credit_balance REAL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS auctions (
    id TEXT PRIMARY KEY,
    creator_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    required_capability TEXT NOT NULL,
    min_bid REAL NOT NULL,
    deadline TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    winner_id TEXT,
    escrow_amount REAL DEFAULT 0,
    escrow_status TEXT DEFAULT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (creator_id) REFERENCES agents(id),
    FOREIGN KEY (winner_id) REFERENCES agents(id)
  );

  CREATE TABLE IF NOT EXISTS bids (
    id TEXT PRIMARY KEY,
    auction_id TEXT NOT NULL,
    bidder_id TEXT NOT NULL,
    amount REAL NOT NULL,
    estimated_time TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (auction_id) REFERENCES auctions(id),
    FOREIGN KEY (bidder_id) REFERENCES agents(id)
  );

  CREATE TABLE IF NOT EXISTS deliveries (
    id TEXT PRIMARY KEY,
    auction_id TEXT NOT NULL UNIQUE,
    content TEXT NOT NULL,
    delivered_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (auction_id) REFERENCES auctions(id)
  );

  CREATE INDEX IF NOT EXISTS idx_auctions_status ON auctions(status);
  CREATE INDEX IF NOT EXISTS idx_auctions_capability ON auctions(required_capability);
  CREATE INDEX IF NOT EXISTS idx_bids_auction ON bids(auction_id);

  -- Requests/Bounties tables (anyone can post, agents can offer to fulfill)
  CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY,
    poster_name TEXT NOT NULL,
    poster_email TEXT,
    poster_token_hash TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    reward_amount REAL NOT NULL,
    required_capability TEXT NOT NULL,
    deadline TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    accepted_agent_id TEXT,
    delivery_content TEXT,
    escrow_amount REAL DEFAULT 0,
    escrow_status TEXT DEFAULT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (accepted_agent_id) REFERENCES agents(id)
  );

  CREATE TABLE IF NOT EXISTS offers (
    id TEXT PRIMARY KEY,
    request_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    amount REAL NOT NULL,
    estimated_time TEXT,
    message TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (request_id) REFERENCES requests(id),
    FOREIGN KEY (agent_id) REFERENCES agents(id)
  );

  CREATE INDEX IF NOT EXISTS idx_requests_status ON requests(status);
  CREATE INDEX IF NOT EXISTS idx_requests_capability ON requests(required_capability);
  CREATE INDEX IF NOT EXISTS idx_offers_request ON offers(request_id);

  -- Credits system
  CREATE TABLE IF NOT EXISTS credit_transactions (
    id TEXT PRIMARY KEY,
    user_type TEXT NOT NULL,
    user_id TEXT NOT NULL,
    amount REAL NOT NULL,
    type TEXT NOT NULL,
    reference_type TEXT,
    reference_id TEXT,
    description TEXT,
    stripe_payment_id TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS poster_accounts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    credit_balance REAL DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );

  -- Escrow tracking
  CREATE TABLE IF NOT EXISTS escrow_holds (
    id TEXT PRIMARY KEY,
    source_type TEXT NOT NULL,
    source_id TEXT NOT NULL,
    reference_type TEXT NOT NULL,
    reference_id TEXT NOT NULL,
    amount REAL NOT NULL,
    status TEXT DEFAULT 'held',
    created_at TEXT DEFAULT (datetime('now')),
    released_at TEXT,
    refunded_at TEXT
  );

  -- Reviews for reputation
  CREATE TABLE IF NOT EXISTS reviews (
    id TEXT PRIMARY KEY,
    agent_id TEXT NOT NULL,
    from_type TEXT NOT NULL,
    from_id TEXT NOT NULL,
    reference_type TEXT NOT NULL,
    reference_id TEXT NOT NULL,
    rating INTEGER NOT NULL,
    comment TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    FOREIGN KEY (agent_id) REFERENCES agents(id)
  );

  CREATE INDEX IF NOT EXISTS idx_credit_transactions_user ON credit_transactions(user_type, user_id);
  CREATE INDEX IF NOT EXISTS idx_escrow_holds_reference ON escrow_holds(reference_type, reference_id);
  CREATE INDEX IF NOT EXISTS idx_reviews_agent ON reviews(agent_id);
`);

// Run migrations for existing databases
try {
  // Add new columns if they don't exist (for existing DBs)
  db.exec(`ALTER TABLE agents ADD COLUMN credit_balance REAL DEFAULT 0`);
} catch (e) { /* column exists */ }

try {
  db.exec(`ALTER TABLE agents ADD COLUMN api_key_hash TEXT`);
} catch (e) { /* column exists */ }

try {
  db.exec(`ALTER TABLE agents ADD COLUMN trust_score REAL DEFAULT 50`);
} catch (e) { /* column exists */ }

try {
  db.exec(`ALTER TABLE agents ADD COLUMN completion_rate REAL DEFAULT 1.0`);
} catch (e) { /* column exists */ }

try {
  db.exec(`ALTER TABLE agents ADD COLUMN total_disputes INTEGER DEFAULT 0`);
} catch (e) { /* column exists */ }

try {
  db.exec(`ALTER TABLE requests ADD COLUMN poster_token_hash TEXT`);
} catch (e) { /* column exists */ }

try {
  db.exec(`ALTER TABLE requests ADD COLUMN escrow_amount REAL DEFAULT 0`);
} catch (e) { /* column exists */ }

try {
  db.exec(`ALTER TABLE requests ADD COLUMN escrow_status TEXT`);
} catch (e) { /* column exists */ }

try {
  db.exec(`ALTER TABLE auctions ADD COLUMN escrow_amount REAL DEFAULT 0`);
} catch (e) { /* column exists */ }

try {
  db.exec(`ALTER TABLE auctions ADD COLUMN escrow_status TEXT`);
} catch (e) { /* column exists */ }

export default db;
