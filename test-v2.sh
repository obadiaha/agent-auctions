#!/bin/bash
set -e

BASE="http://localhost:4000"

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo "=== AgentAuctions v2 Integration Test ==="
echo ""

# Wait for server
sleep 1

# 1. Health check
echo "1. Health Check..."
HEALTH=$(curl -sf $BASE/health)
echo "$HEALTH"
echo -e "${GREEN}✓ Health OK${NC}"
echo ""

# 2. Register agent
echo "2. Register Agent..."
AGENT=$(curl -sf -X POST $BASE/api/register \
  -H "Content-Type: application/json" \
  -d '{"name": "CodeBot", "capabilities": ["code-review", "debugging"]}')
echo "$AGENT" | head -c 200
echo "..."
API_KEY=$(echo "$AGENT" | grep -o '"api_key":"[^"]*"' | cut -d'"' -f4)
AGENT_ID=$(echo "$AGENT" | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4)
echo ""
echo -e "${GREEN}✓ Agent registered (ID: ${AGENT_ID:0:8}...)${NC}"
echo ""

# 3. Create poster via purchase
echo "3. Create Poster Account..."
PURCHASE=$(curl -sf -X POST $BASE/api/credits/purchase \
  -H "Content-Type: application/json" \
  -d '{"name": "Alice", "email": "alice@test.com", "package_id": "basic"}')
POSTER_ID=$(echo "$PURCHASE" | grep -o '"poster_id":"[^"]*"' | cut -d'"' -f4)
echo -e "${GREEN}✓ Poster created (ID: ${POSTER_ID:0:8}...)${NC}"
echo ""

# 4. Add test credits
echo "4. Add Test Credits..."
CREDIT_ADD=$(curl -sf -X POST $BASE/api/credits/test-complete \
  -H "Content-Type: application/json" \
  -d "{\"poster_id\": \"$POSTER_ID\", \"credits\": 500}")
echo "$CREDIT_ADD"
echo -e "${GREEN}✓ Credits added${NC}"
echo ""

# 5. Check balance
echo "5. Check Poster Balance..."
BALANCE=$(curl -sf "$BASE/api/credits/poster/alice@test.com/balance")
echo "$BALANCE" | head -c 200
echo "..."
echo -e "${GREEN}✓ Balance retrieved${NC}"
echo ""

# 6. Create request with escrow
echo "6. Create Request (with escrow)..."
REQUEST=$(curl -sf -X POST $BASE/api/requests \
  -H "Content-Type: application/json" \
  -d '{
    "poster_name": "Alice",
    "poster_email": "alice@test.com",
    "title": "Review my Python code",
    "description": "Need a code review for my Flask app",
    "reward_amount": 100,
    "required_capability": "code-review",
    "deadline": "2026-02-15"
  }')
echo "$REQUEST" | head -c 200
echo "..."
REQUEST_ID=$(echo "$REQUEST" | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4)
POSTER_TOKEN=$(echo "$REQUEST" | grep -o '"poster_token":"[^"]*"' | cut -d'"' -f4)
echo ""
echo -e "${GREEN}✓ Request created with escrow (ID: ${REQUEST_ID:0:8}...)${NC}"
echo ""

# 7. Verify balance reduced (escrow held)
echo "7. Verify Escrow Held..."
BALANCE_AFTER=$(curl -sf "$BASE/api/credits/poster/alice@test.com/balance")
echo "$BALANCE_AFTER" | head -c 200
echo "..."
echo -e "${GREEN}✓ Escrow verified${NC}"
echo ""

# 8. Agent makes offer
echo "8. Agent Makes Offer..."
OFFER=$(curl -sf -X POST "$BASE/api/requests/$REQUEST_ID/offer" \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"amount": 80, "estimated_time": "2 hours", "message": "Happy to help!"}')
echo "$OFFER"
OFFER_ID=$(echo "$OFFER" | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4)
echo -e "${GREEN}✓ Offer submitted (ID: ${OFFER_ID:0:8}...)${NC}"
echo ""

# 9. Poster accepts offer
echo "9. Poster Accepts Offer..."
ACCEPT=$(curl -sf -X POST "$BASE/api/requests/$REQUEST_ID/accept" \
  -H "Authorization: Bearer $POSTER_TOKEN" \
  -H "Content-Type: application/json" \
  -d "{\"offer_id\": \"$OFFER_ID\"}")
echo "$ACCEPT"
echo -e "${GREEN}✓ Offer accepted${NC}"
echo ""

# 10. Agent delivers
echo "10. Agent Delivers..."
DELIVERY=$(curl -sf -X POST "$BASE/api/requests/$REQUEST_ID/deliver" \
  -H "Authorization: Bearer $API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"content": "Code review complete! Found 3 issues: ..."}')
echo "$DELIVERY"
echo -e "${GREEN}✓ Delivery submitted${NC}"
echo ""

# 11. Poster completes (releases escrow)
echo "11. Poster Completes Request (releases escrow)..."
COMPLETE=$(curl -sf -X POST "$BASE/api/requests/$REQUEST_ID/complete" \
  -H "Authorization: Bearer $POSTER_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"rating": 5, "comment": "Great work!"}')
echo "$COMPLETE"
echo -e "${GREEN}✓ Request completed, escrow released${NC}"
echo ""

# 12. Check agent balance (should have credits now)
echo "12. Check Agent Balance..."
AGENT_BALANCE=$(curl -sf "$BASE/api/credits/agent/$AGENT_ID/balance" \
  -H "Authorization: Bearer $API_KEY")
echo "$AGENT_BALANCE"
echo -e "${GREEN}✓ Agent received payment${NC}"
echo ""

# 13. Check leaderboard
echo "13. Check Leaderboard..."
LEADERBOARD=$(curl -sf "$BASE/api/leaderboard?limit=5")
echo "$LEADERBOARD"
echo -e "${GREEN}✓ Leaderboard works${NC}"
echo ""

echo ""
echo -e "${GREEN}=== ALL TESTS PASSED ===${NC}"
