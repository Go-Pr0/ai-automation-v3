# Slug-Based Index Routing Plan

## Problem

Current routing is inconsistent:
- System indices: `/trade/total` (slug in path)
- Custom indices: `/trade?index=42` (numeric ID in query param)

Issues:
- Two patterns for the same concept
- Numeric IDs exposed (enumerable, meaningless, environment-specific)
- Slug mapping hardcoded in frontend
- Custom indices don't get shareable URLs

## Solution

Unified slug-based routing with user-scoped namespaces.

### URL Structure

```
/trade/{user_prefix}/{slug}
```

Examples:
```
/trade/system/total           → System TOTAL index
/trade/system/total3          → System TOTAL3 index
/trade/742d35cc/my-basket     → User's custom index
/trade/742d35cc/tech-plays    → User's another custom index
```

### User Prefix

- Derived from wallet address: first 8 hex chars after `0x`
- Example: `0x742d35Cc6634...` → `742d35cc`
- Stored on user record at first interaction
- Collision handling: extend to 10+ chars if needed (rare)

### Database Changes

**Add to User model:**
```python
url_prefix = Column(String(12), unique=True, index=True)
```

**Add to Index model:**
```python
slug = Column(String(100), nullable=False, index=True)

__table_args__ = (
    UniqueConstraint('slug', 'user_id', name='uq_index_slug_per_user'),
)
```

### Slug Generation

Auto-generated from index name on creation:

```python
def generate_slug(name: str) -> str:
    slug = name.lower()
    slug = re.sub(r'[^a-z0-9]+', '-', slug)  # Replace non-alphanumeric with hyphens
    slug = slug.strip('-')                    # Remove leading/trailing hyphens
    return slug[:100]                         # Max length
```

Examples:
- "My Tech Basket" → `my-tech-basket`
- "BTC + ETH Only" → `btc-eth-only`
- "TOTAL" → `total`

### Collision Handling

Per-user uniqueness only:

```python
def ensure_unique_slug(db, user_id: str, base_slug: str) -> str:
    slug = base_slug
    counter = 2

    while db.query(Index).filter(
        Index.slug == slug,
        Index.user_id == user_id
    ).exists():
        slug = f"{base_slug}-{counter}"
        counter += 1

    return slug
```

User A and User B can both have `my-basket` - they're in different namespaces.

### Backend Routes

**New routes:**
```python
# Get index by user prefix + slug
GET /indices/u/{user_prefix}/{slug}
GET /indices/u/{user_prefix}/{slug}/dashboard

# System indices shorthand
GET /indices/system/{slug}
GET /indices/system/{slug}/dashboard
```

**Keep existing routes for internal use:**
```python
GET /indices/{id}           # Internal, by numeric ID
GET /indices/{id}/dashboard
```

### Frontend Routes

```typescript
// App.tsx routes
<Route path="/trade/system/:slug" element={<TradingPage />} />
<Route path="/trade/:userPrefix/:slug" element={<TradingPage />} />
<Route path="/trade" element={<TradingPage />} />  // Default, redirects
```

### Route Resolution Logic

```typescript
// TradingPage.tsx
const { userPrefix, slug } = useParams();

if (userPrefix === 'system') {
  // Fetch system index
  return useSystemIndex(slug);
}

if (userPrefix && slug) {
  // Fetch user's index by prefix + slug
  return useUserIndex(userPrefix, slug);
}

// No params - redirect to default (system/total or user's first index)
```

### Migration Steps

1. **Add columns** (nullable initially)
   - User: `url_prefix`
   - Index: `slug`

2. **Backfill existing data**
   - Generate `url_prefix` for all users from wallet addresses
   - Generate `slug` for all indices from names
   - Handle collisions

3. **Add new API routes** alongside existing ones

4. **Update frontend** to use new URL structure

5. **Add redirects** from old URLs to new ones
   - `/trade?index=42` → `/trade/742d35cc/my-basket`
   - `/trade/total` → `/trade/system/total`

6. **Remove old routes** after transition period

### System Index Protection

Reserved slugs that users cannot create:

```python
RESERVED_SLUGS = {'total', 'total3', 'others'}

# In create_index:
if slug in RESERVED_SLUGS:
    raise HTTPException(400, "This name is reserved for system indices")
```

### Benefits

- Consistent URL pattern for all indices
- Meaningful, shareable URLs
- User namespace prevents global collision issues
- Portable across environments
- SEO-friendly (if ever needed)
- Clear ownership in URL structure

### Example URLs After Migration

```
# System indices
/trade/system/total
/trade/system/total3
/trade/system/others

# User indices
/trade/742d35cc/my-tech-basket
/trade/742d35cc/btc-eth-only
/trade/a1b2c3d4/altcoin-plays

# API calls
GET /indices/system/total/dashboard
GET /indices/u/742d35cc/my-tech-basket/dashboard
```

---

## Multi-User Authorization Analysis

### Current State: SECURE ✓

The existing system properly handles multi-user authorization:

| Scenario | Endpoint | Result |
|----------|----------|--------|
| User A gets User B's index | `GET /indices/{id}` | **403 Forbidden** |
| User A views User B's dashboard | `GET /indices/{id}/dashboard` | **403 Forbidden** |
| User A rebalances User B's index | `POST /indices/{id}/rebalance` | **403 Forbidden** |
| User A deletes User B's index | `DELETE /indices/{id}` | **403 Forbidden** |

**How it works:**
- Centralized `get_index_for_user(db, index_id, user_id)` helper
- Checks `index.user_id == authenticated_user_id`
- System indices have `user_id = None` (accessible to all)
- Custom indices require exact owner match

### New Routing Must Maintain Security

The new slug-based routes MUST preserve these guarantees:

```python
@router.get("/u/{user_prefix}/{slug}")
async def get_index_by_slug(
    user_prefix: str,
    slug: str,
    db: Session = Depends(get_user_db),
    user_id: str = Depends(optional_user_id),
):
    # 1. Resolve user_prefix to actual user_id
    owner = db.query(User).filter(User.url_prefix == user_prefix).first()
    if not owner:
        raise HTTPException(404, "User not found")

    # 2. Find index by slug + owner
    index = db.query(Index).filter(
        Index.slug == slug,
        Index.user_id == owner.wallet_address
    ).first()
    if not index:
        raise HTTPException(404, "Index not found")

    # 3. Authorization check - CRITICAL
    # Only owner can access their custom indices
    if index.user_id != user_id:
        raise HTTPException(403, "Access denied")

    return index
```

### Edge Cases to Handle

#### 1. User A visits `/trade/742d35cc/my-basket` (User B's index)

**Current behavior needed:** 403 Forbidden

```python
# User A is authenticated as 0xAAAA...
# URL prefix 742d35cc belongs to User B (0xBBBB...)
# Index "my-basket" has user_id = 0xBBBB...
# Check: 0xBBBB != 0xAAAA → 403
```

#### 2. User A tries to rebalance via `/indices/u/742d35cc/my-basket/rebalance`

**Current behavior needed:** 403 Forbidden

Same ownership check applies to all mutating operations.

#### 3. Unauthenticated user visits `/trade/742d35cc/my-basket`

**Current behavior needed:** 403 Forbidden

```python
# user_id = "__public__" (unauthenticated constant)
# index.user_id = "0xBBBB..."
# Check: "0xBBBB" != "__public__" → 403
```

#### 4. Anyone visits `/trade/system/total`

**Current behavior needed:** 200 OK (public access)

```python
# System indices have user_id = None
# Allow access regardless of authentication status
```

### Future Consideration: Public/Shared Indices

If indices can be made public/shareable in the future:

```python
class Index(Base):
    # ... existing fields ...
    is_public = Column(Boolean, default=False)  # NEW
```

Authorization would become:

```python
def authorize_index_access(index: Index, user_id: str) -> bool:
    # System indices: always accessible
    if index.user_id is None:
        return True

    # Owner: always accessible
    if index.user_id == user_id:
        return True

    # Public custom indices: readable by anyone
    if index.is_public:
        return True  # But only for GET, not mutations

    return False
```

Mutations (rebalance, delete) would still require ownership:

```python
def authorize_index_mutation(index: Index, user_id: str) -> bool:
    # Only owner can mutate, regardless of public status
    return index.user_id == user_id
```

### Security Invariants

The new routing MUST maintain these invariants:

1. **Custom indices are private by default** - only owner can view/modify
2. **System indices are public** - anyone can view, no one can modify
3. **All mutations require ownership** - rebalance, delete, etc.
4. **User data (portfolios, orders) always filtered by user_id** - never leak across users
5. **URL structure does not bypass authorization** - prefix in URL is for routing, not auth
