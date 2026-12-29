# SplitSync — Collaborative Group Expense & Debt Simplifier

A full-stack React + Express + MongoDB implementation of the UDGAM'27 Road to Internfair Web Development problem statement.

## Features
- Multi-group workspace and 6-character invite codes (`/group/:code`)
- Member roster, profile claiming, and referential-integrity protection
- Equal, exact-amount, and percentage/share-weight expense splits
- Integer paise arithmetic (no floating-point currency storage)
- Greedy debt simplification and one-click settlement recording
- Activity feed, 12-second polling, and manual sync
- Offline read fallback using localStorage
- CSV export and copyable settlement reminders
- Category and net-balance visualizations
- REST API with MongoDB persistence

## Requirements
- Node.js 18+
- MongoDB local instance or MongoDB Atlas connection string

## Run locally

### 1. Backend
```bash
cd server
cp .env.example .env
# Set MONGODB_URI in .env
npm install
npm run dev
```
API runs at `http://localhost:4000`.

### 2. Frontend
In a second terminal:
```bash
cd client
cp .env.example .env
npm install
npm run dev
```
Open `http://localhost:5173`.

## Environment variables

Server `.env`:
- `PORT=4000`
- `MONGODB_URI=mongodb://127.0.0.1:27017/splitsync`
- `CLIENT_ORIGIN=http://localhost:5173`
- `PUBLIC_BASE_URL=http://localhost:5173`

Client `.env`:
- `VITE_API_URL=http://localhost:4000/api`

## REST API

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/groups` | Create group and initial members |
| GET | `/api/groups/:code` | Get group, ledger, balances, settlements |
| POST | `/api/groups/:code/members` | Add a teammate |
| DELETE | `/api/groups/:code/members/:memberId` | Remove unused member; blocked if referenced |
| POST | `/api/groups/:code/expenses` | Add expense or settlement |
| DELETE | `/api/groups/:code/expenses/:id` | Delete expense and refresh state |
| GET | `/api/health` | Health check |

Expense payload:
```json
{
  "title": "Airport cab",
  "amountPaise": 120000,
  "paidById": "member-id",
  "category": "Travel",
  "splitType": "equal",
  "splits": [{"memberId":"member-id","amountPaise":60000}],
  "isSettlement": false
}
```

For `splitType: "shares"`, provide `splits` as `{memberId, weight}`. The backend converts weights to exact paise shares with deterministic remainder allocation.

## Important implementation notes
- All persisted monetary amounts are integer paise.
- Equal and share splits allocate leftover paise deterministically, so the sum always equals the bill.
- A member referenced by any expense or settlement cannot be deleted.
- Settlement suggestions are generated from net balances using the largest-debtor/largest-creditor greedy algorithm.
- The optional edit PIN is not implemented; it is an optional stretch item in the statement.

## Deployment
Deploy the server to Render/Railway and set `MONGODB_URI`, `CLIENT_ORIGIN`, and `PUBLIC_BASE_URL`. Deploy the client to Netlify/Vercel and set `VITE_API_URL` to the deployed server's `/api` URL. Add the deployed frontend origin to `CLIENT_ORIGIN`.
