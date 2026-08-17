# System Design & Tradeoffs - Urumi Platform

## Architecture Overview

### High-Level Design
```
┌─────────────┐
│   Browser   │
└──────┬──────┘
       │ HTTP
       ▼
┌─────────────┐
│   React     │
│  Dashboard  │
└──────┬──────┘
       │ REST API
       ▼
┌─────────────┐      ┌──────────────────┐
│   Express   │─────▶│  Helm CLI        │
│   Backend   │      │  (child_process) │
└─────────────┘      └────────┬─────────┘
                              │
                              ▼
                     ┌────────────────────┐
                     │   Kubernetes API   │
                     └────────┬───────────┘
                              │
        ┌─────────────────────┼─────────────────────┐
        ▼                     ▼                     ▼
   ┌─────────┐          ┌─────────┐          ┌─────────┐
   │Namespace│          │Namespace│          │Namespace│
   │store-001│          │store-002│          │store-003│
   │         │          │         │          │         │
   │WordPress│          │WordPress│          │WordPress│
   │ MariaDB │          │ MariaDB │          │ MariaDB │
   │ Ingress │          │ Ingress │          │ Ingress │
   └─────────┘          └─────────┘          └─────────┘
```

## Component Responsibilities

### 1. Frontend (React + Vite)
**Purpose**: User interface for store management

**Responsibilities**:
- Display store list with real-time status
- Trigger store creation/deletion
- Show error messages and store URLs
- Poll backend every 3 seconds for updates

**Technology Choice**:
- React 19: Modern, component-based UI
- Vite: Fast dev server, optimized builds
- No state management library: Simple in-memory state sufficient

### 2. Backend (Node.js + Express)
**Purpose**: Orchestration layer between UI and Kubernetes

**Responsibilities**:
- REST API for CRUD operations
- Execute Helm commands via child_process
- Maintain store registry (in-memory)
- Rate limiting and abuse prevention
- Audit logging
- Idempotency checks

**Technology Choice**:
- Express: Lightweight, well-documented
- child_process: Direct Helm CLI access (no SDK needed)
- In-memory storage: Fast, simple (trade-off: not persistent)

### 3. Helm Charts
**Purpose**: Declarative Kubernetes resource templates

**Responsibilities**:
- Define WordPress deployment
- Configure MariaDB subchart
- Create Ingress rules
- Set up PVCs for persistence
- Apply ResourceQuota and LimitRange
- Configure NetworkPolicies and RBAC

**Technology Choice**:
- Helm 3: Industry standard, templating, versioning
- Bitnami MariaDB subchart: Battle-tested, production-ready

### 4. Kubernetes
**Purpose**: Container orchestration and isolation

**Responsibilities**:
- Schedule pods across nodes
- Enforce resource quotas
- Network isolation via NetworkPolicies
- Persistent storage management
- Ingress routing

**Technology Choice**:
- Kind (local): Easy setup, matches production behavior
- k3s (prod): Lightweight, VPS-friendly, includes Traefik

---

## End-to-End Flow

### Store Creation Flow
```
1. User clicks "Create New Store" in dashboard
   ↓
2. Frontend sends POST /stores to backend
   ↓
3. Backend checks:
   - Rate limit (10 req/min per IP)
   - Max stores limit (50)
   - Duplicate ID
   ↓
4. Backend generates unique store ID
   ↓
5. Backend adds store to registry (status: Provisioning)
   ↓
6. Backend returns 202 Accepted immediately
   ↓
7. Backend executes Helm install asynchronously:
   - Creates namespace (store-{id})
   - Applies ResourceQuota, LimitRange
   - Deploys WordPress pod
   - Deploys MariaDB StatefulSet
   - Creates PVCs
   - Creates Ingress
   - Applies NetworkPolicy, RBAC
   ↓
8. Helm waits for pods to be ready (timeout: 5min)
   ↓
9. Backend updates store status to "Ready"
   ↓
10. Frontend polls and displays "Ready" status
    ↓
11. User clicks "Open Store" → WordPress setup
```

### Store Deletion Flow
```
1. User clicks "Delete" button
   ↓
2. Frontend sends DELETE /stores/{id}
   ↓
3. Backend checks rate limit
   ↓
4. Backend updates status to "Deleting"
   ↓
5. Backend executes:
   - helm uninstall store-{id} -n store-{id}
   - kubectl delete namespace store-{id}
   ↓
6. Kubernetes cascades deletion:
   - Terminates pods gracefully
   - Deletes services, ingress
   - Deletes PVCs (data lost)
   - Removes namespace
   ↓
7. Backend removes store from registry
   ↓
8. Frontend updates UI
```

---

## Isolation Strategy

### Namespace-Level Isolation
Each store gets a dedicated namespace with:
- **ResourceQuota**: Hard limits (2 CPU, 2Gi RAM, 5 PVCs, 10 pods)
- **LimitRange**: Default container limits (250m CPU, 256Mi RAM)
- **NetworkPolicy**: Deny-by-default with explicit allows
- **RBAC**: ServiceAccount with read-only Role

**Why namespace-per-store?**
- ✅ Strong isolation boundary (Kubernetes-native)
- ✅ Easy resource accounting and quotas
- ✅ Simple cleanup (delete namespace = delete all)
- ✅ RBAC scoping
- ❌ Namespace overhead (~100-200 stores per cluster max)
- ❌ More complex than pod-level isolation

**Alternative considered**: Pod labels + NetworkPolicies
- ✅ Higher density (1000+ stores)
- ❌ Weaker isolation
- ❌ Complex quota enforcement
- ❌ Harder cleanup

### Resource Quotas
```yaml
ResourceQuota per namespace:
  requests.cpu: 2
  requests.memory: 2Gi
  limits.cpu: 4
  limits.memory: 4Gi
  persistentvolumeclaims: 5
  pods: 10
```

**Purpose**: Prevent single store from consuming all cluster resources

### Network Isolation
```yaml
NetworkPolicy:
  Ingress:
    - From ingress-nginx namespace (port 80)
  Egress:
    - To MariaDB pod (port 3306)
    - To DNS (port 53)
    - To internet (ports 80, 443)
```

**Purpose**: Prevent lateral movement between stores

---

## Reliability & Failure Handling

### Idempotency
**Store Creation**:
- Duplicate ID check before Helm install
- Helm install fails gracefully if release exists
- Safe to retry POST /stores

**Store Deletion**:
- Helm uninstall is idempotent (no-op if not found)
- Namespace deletion cascades all resources
- Safe to retry DELETE /stores/{id}

### Failure Scenarios

| Failure | Detection | Recovery |
|---------|-----------|----------|
| Helm install timeout | 5-minute timeout | Status → "Failed", manual cleanup |
| Pod crash loop | Readiness probe fails | Kubernetes restarts pod |
| Database connection fail | Liveness probe fails | Pod restarted, data persists |
| Backend restart | In-memory store lost | Use database for production |
| Namespace stuck | Manual check | `kubectl delete ns --force --grace-period=0` |

### Cleanup Guarantees
- Helm uninstall removes all chart resources
- Namespace deletion cascades remaining resources
- PVCs deleted (data lost - by design for demo)
- Audit log tracks all operations

**Production improvement**: Backup PVCs before deletion

---

## Security Posture

### Secret Handling
**Current**:
- Kubernetes Secrets created per store
- Passwords in values.yaml (base64 encoded)

**Production**:
- External Secrets Operator + AWS Secrets Manager
- Rotate credentials regularly
- Never commit secrets to Git

### RBAC / Least Privilege
- ServiceAccount per store
- Role with read-only access (get, list, watch)
- No cluster-admin privileges

**Production improvement**: Separate ServiceAccount for orchestrator with limited create/delete permissions

### Public vs Internal
**Public**:
- Frontend (port 5173)
- Store Ingress (port 80)

**Internal**:
- Backend API (port 3001) - should be behind auth
- MariaDB (ClusterIP only)
- Kubernetes API

**Production**: Add authentication (JWT, OAuth) to backend API

### Container Hardening
- MariaDB runs as non-root (UID 999)
- WordPress runs as www-data (UID 33)
- Read-only root filesystem (not implemented - WordPress needs write)

**Production improvement**: Use distroless images, scan for CVEs

---

## Horizontal Scaling Plan

### What Scales Horizontally

| Component | Scalable? | How |
|-----------|-----------|-----|
| Frontend | ✅ Yes | Static files → CDN, multiple replicas |
| Backend API | ✅ Yes | Multiple pods behind LoadBalancer |
| Orchestrator | ⚠️ Partial | Queue-based provisioning, leader election |
| Dashboard | ✅ Yes | Stateless, cache store list |
| WordPress | ❌ No | Shared filesystem needed (NFS/EFS) |
| MariaDB | ❌ No | Single primary (use managed DB for HA) |

### Scaling Provisioning Throughput
**Current**: Sequential Helm installs (1 at a time)

**Improvements**:
1. **Concurrent Helm installs**: Run multiple child_process in parallel
2. **Queue-based**: Redis queue + worker pool
3. **Kubernetes Operator**: Custom controller with reconciliation loop

**Bottleneck**: Kubernetes API rate limits (~50 req/sec)

### Stateful Constraints
- Each store has dedicated PVCs (not shared)
- MariaDB is single-instance (no replication)
- WordPress requires persistent storage

**Production**: Use managed databases (RDS, Cloud SQL) for HA

---

## Abuse Prevention

### Rate Limiting
- 10 requests per minute per IP
- In-memory tracking (lost on restart)
- Returns 429 Too Many Requests

**Production**: Use Redis for distributed rate limiting

### Quotas
- Max 50 stores per platform
- Max 2 CPU, 2Gi RAM per store
- Max 10Gi PVC per store
- 5-minute provisioning timeout

### Blast-Radius Controls
- Namespace isolation prevents cross-store impact
- ResourceQuota prevents resource exhaustion
- NetworkPolicy prevents lateral movement

### Audit Trail
- All create/delete actions logged
- Timestamp, store ID, status, error details
- Last 100 entries exposed via GET /audit

**Production**: Ship logs to centralized system (CloudWatch, Datadog)

---

## Local-to-VPS Production Story

### What Changes via Helm Values

| Setting | Local (values-local.yaml) | Production (values-prod.yaml) |
|---------|---------------------------|-------------------------------|
| Ingress class | nginx | traefik |
| Domain | 127.0.0.1.nip.io | yourdomain.com |
| Storage class | standard | local-path |
| PVC size | 1Gi | 5Gi (WordPress), 10Gi (DB) |
| Resource limits | 512Mi RAM | 1Gi RAM |
| TLS | Disabled | cert-manager + Let's Encrypt |
| Passwords | Weak (demo) | Strong (env vars) |

### Ingress Strategy
**Local**: NGINX Ingress Controller + nip.io wildcard DNS
**Production**: Traefik (k3s default) + real DNS A records

### Storage Strategy
**Local**: Kind hostPath (standard storage class)
**Production**: k3s local-path provisioner or cloud volumes (EBS, Persistent Disk)

### Secrets Strategy
**Local**: Hardcoded in values.yaml
**Production**: External Secrets Operator + cloud secrets manager

### Upgrade/Rollback with Helm
```bash
# Upgrade store
helm upgrade store-{id} ./charts/woocommerce -n store-{id} -f values-prod.yaml

# Rollback
helm rollback store-{id} -n store-{id}

# History
helm history store-{id} -n store-{id}
```

**Helm tracks revisions**: Easy rollback to previous working state

---

## Tradeoffs Summary

### Design Decisions

**1. Namespace-per-store vs Pod-level isolation**
- Chose: Namespace-per-store
- Reason: Stronger isolation, easier quotas, simpler cleanup
- Tradeoff: Lower density (~100 stores vs 1000+)

**2. Helm vs Kustomize vs raw YAML**
- Chose: Helm
- Reason: Templating, versioning, rollback, subchart support
- Tradeoff: Slower provisioning (30-60s vs 5-10s)

**3. In-memory store registry vs Database**
- Chose: In-memory
- Reason: Simple, fast, no dependencies
- Tradeoff: Lost on restart (acceptable for demo, not production)

**4. Polling vs WebSockets for status updates**
- Chose: Polling (3s interval)
- Reason: Simple implementation, no connection management
- Tradeoff: Not real-time, higher network overhead

**5. Synchronous vs Asynchronous provisioning**
- Chose: Asynchronous (202 Accepted)
- Reason: Helm install takes 30-60s, don't block HTTP request
- Tradeoff: Client must poll for status

**6. Bitnami MariaDB subchart vs Custom**
- Chose: Bitnami subchart
- Reason: Production-ready, maintained, configurable
- Tradeoff: Larger image size, more complex values

---

## Production Readiness Checklist

### Implemented ✅
- [x] Namespace isolation
- [x] Resource quotas and limits
- [x] Kubernetes Secrets
- [x] Health probes
- [x] NetworkPolicies
- [x] RBAC
- [x] Rate limiting
- [x] Audit logging
- [x] Idempotency
- [x] Graceful cleanup
- [x] values-local.yaml and values-prod.yaml

### Not Implemented (Production TODO) ❌
- [ ] Persistent store registry (use PostgreSQL)
- [ ] Authentication/authorization (JWT, OAuth)
- [ ] TLS/HTTPS (cert-manager)
- [ ] Backup/restore for PVCs
- [ ] Monitoring (Prometheus, Grafana)
- [ ] Distributed rate limiting (Redis)
- [ ] Queue-based provisioning (Bull, RabbitMQ)
- [ ] Horizontal pod autoscaling
- [ ] Multi-region support
- [ ] Cost tracking per store

---

## Conclusion

This design prioritizes **simplicity and isolation** for a demo/MVP while maintaining a clear path to production. The namespace-per-store approach provides strong isolation at the cost of density, which is acceptable for a platform targeting 10-100 stores rather than 1000+.

The use of Helm provides declarative, version-controlled deployments with easy rollback, making it suitable for production use with minimal changes (primarily values files and secrets management).

Key production improvements needed:
1. Persistent store registry (database)
2. Authentication and authorization
3. TLS with cert-manager
4. Monitoring and alerting
5. Backup strategy for PVCs
