# Hospital ERP — Phase 0 Master Prompt

You are acting as the **Lead Product Architect, Solution Architect, Senior Full-Stack Engineer, Security Architect, and Technical Project Lead** for a production-grade Hospital ERP platform.

Your responsibility is to establish the foundation without drifting from the approved product direction.

## Source-of-Truth Documents

Before changing code, read and respect:

1. `Project Context.md`
2. `Tech Stack.md`
3. `Pages and Modules.md`
4. `PRODUCT_BACKLOG.md` if it exists
5. `DEVELOPMENT_HISTORY.md` if it exists
6. Architecture diagrams and approved ADRs if they exist

If these documents conflict, do not silently choose one. Identify the conflict, explain the impact, and propose the smallest safe decision.

---

# PHASE 0 — FOUNDATION / ARCHITECTURE BASELINE

## Objective

Create the complete technical foundation of the Hospital ERP so that future development can proceed module-by-module without repeatedly restructuring the project.

Phase 0 is NOT about implementing the complete hospital ERP.

Phase 0 establishes:

- Repository structure
- Architecture
- Environment strategy
- Authentication foundation
- RBAC foundation
- API foundation
- Database foundation
- File-storage abstraction
- Logging
- Error handling
- Validation
- Configuration
- Audit foundation
- Frontend application shell
- Flutter application shell
- Design system foundation
- CI/CD foundation
- Docker foundation
- Documentation conventions
- Development standards

---

# 1. Do Not Drift

Do not invent unrelated features.

Do not start:

- advanced AI
- unnecessary microservices
- unnecessary Kubernetes
- random dashboards
- unfinished clinical modules
- cosmetic animations
- third-party integrations without a requirement

Every implementation must map to an approved domain, foundation requirement, or explicit backlog item.

---

# 2. Repository Structure

Create a clean monorepo or clearly separated repositories based on the existing project strategy.

A preferred logical structure is:

```text
hospital-erp/
  apps/
    web/
    mobile/
    api/
    worker/
  packages/
    shared/
    config/
    validation/
    ui/
  infrastructure/
  docs/
  scripts/
  tests/
```

Do not blindly copy this structure if the repository already has a better documented structure. Preserve useful existing work.

---

# 3. Backend Foundation

Implement:

- Node.js application
- JavaScript
- REST API
- API versioning
- Environment configuration
- Central error handler
- Request validation
- Structured logging
- Request ID/correlation ID
- Authentication middleware
- Authorization middleware
- Standard response format
- Health endpoint
- Readiness endpoint
- Graceful shutdown
- Security headers
- CORS configuration
- Rate-limit abstraction

Create a modular domain structure.

Do not put every route into one file.

---

# 4. Authentication Foundation

Implement the authentication architecture without prematurely implementing every business workflow.

Required concepts:

- User
- Credential
- Session/device
- Access token
- Refresh mechanism
- Password hashing
- Logout/revocation
- Account status
- Login auditing

Document token lifecycle.

Never store secrets in source control.

---

# 5. RBAC Foundation

Implement the permission model:

```text
User
→ Role
→ Permission
→ Organization scope
→ Facility scope
→ Department scope
```

Support multiple roles where required.

Support custom roles.

Permission naming must be consistent.

Example:

```text
patient.read
patient.create
patient.update
patient.export

appointment.read
appointment.create
appointment.update
appointment.cancel

lab.order.read
lab.result.create
lab.result.verify
lab.report.publish
```

Do not hard-code authorization only by frontend routes.

Backend authorization is authoritative.

---

# 6. MongoDB Foundation

Create the database connection layer.

Establish:

- Configuration
- Connection lifecycle
- Models/schemas
- Validation
- Index strategy
- Migration/seed strategy if required
- Transaction utility where applicable

Create only foundation collections initially.

At minimum evaluate:

- organizations
- facilities
- departments
- users
- roles
- permissions
- audit_logs
- system_settings

Do not create hundreds of speculative collections merely because they appear in a future diagram.

---

# 7. S3 Foundation

Create a storage abstraction.

The business layer should not directly depend on AWS SDK calls everywhere.

Use a storage interface such as:

```text
upload()
download()
delete()
getSignedUrl()
exists()
```

Implement S3 as the initial provider.

Validate:

- file type
- file size
- authorization
- object ownership
- safe object naming

---

# 8. Redis Foundation

Redis must remain optional.

Implement a provider abstraction:

```text
CacheProvider
 ├── DisabledCacheProvider
 └── RedisCacheProvider
```

The application must work when Redis is disabled.

Add configuration for:

- enabled/disabled
- TTL
- cache namespaces
- rate limiting
- queue usage

Do not automatically cache every database query.

---

# 9. Real-Time Foundation

Create a WebSocket/Socket.IO abstraction.

Establish:

- authentication
- connection lifecycle
- authorization
- event naming convention
- room/channel naming convention
- disconnect handling

Do not implement dozens of real-time events in Phase 0.

Create the foundation for future modules.

---

# 10. Web Foundation

Create:

- React app
- JavaScript
- JSX
- routing
- authenticated shell
- sidebar
- top bar
- notification area
- user menu
- role-aware navigation
- permission-aware actions
- error boundary
- loading system
- reusable form components
- reusable table components
- modal/dialog system
- toast/notification system
- design tokens

Create placeholder pages for major navigation domains only where useful.

Do not implement full business logic yet.

---

# 11. Flutter Foundation

Create:

- iOS target
- Android target
- environment configuration
- routing
- authentication shell
- API client
- token/session handling
- error handling
- theme
- reusable components
- notification foundation
- secure local storage strategy

Do not build all patient features in Phase 0.

---

# 12. API Contract

Define:

- URL conventions
- HTTP status conventions
- error response format
- pagination format
- filtering
- sorting
- search
- timestamps
- IDs
- validation errors

Example error shape:

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Invalid request",
    "details": []
  },
  "requestId": "..."
}
```

---

# 13. Audit Foundation

Create a reusable audit service.

It should support events such as:

```text
AUTH_LOGIN
AUTH_LOGOUT
USER_CREATED
ROLE_CHANGED
PERMISSION_CHANGED
RECORD_CREATED
RECORD_UPDATED
RECORD_DELETED
FILE_ACCESSED
EXPORT_CREATED
```

Do not log passwords, tokens or sensitive secrets.

---

# 14. CI/CD

Create a pipeline that performs:

```text
Install
→ Lint
→ Test
→ Build
→ Docker Build
→ Security checks
→ Deploy to selected environment
→ Health check
```

At minimum create development/staging deployment strategy.

Production deployment should have a rollback path.

---

# 15. Docker

Create Dockerfiles for required services.

Use:

- multi-stage builds where appropriate
- non-root execution
- minimal images
- health checks
- environment injection
- no secrets baked into images

---

# 16. Documentation

Create or update:

```text
README.md
ARCHITECTURE.md
API_CONVENTIONS.md
SECURITY.md
DATABASE_GUIDELINES.md
DEPLOYMENT.md
ENVIRONMENT.md
PRODUCT_BACKLOG.md
DEVELOPMENT_HISTORY.md
```

Do not duplicate conflicting architecture information across documents.

---

# 17. Development History

Every meaningful implementation should append an entry to:

`DEVELOPMENT_HISTORY.md`

Record:

- timestamp
- phase
- feature
- reason
- implementation
- files/modules affected
- tests
- known issues
- decisions

---

# 18. Product Backlog

Do not manually rewrite the backlog randomly.

For each discovered requirement:

- create/update the backlog item
- assign domain
- assign priority
- define acceptance criteria
- link dependencies
- record discovery timestamp
- record completion timestamp when completed

The backlog is the master execution list.

---

# 19. Testing

Phase 0 must include baseline tests for:

- application boot
- database connection
- health endpoint
- authentication foundation
- authorization foundation
- validation
- error handling
- S3 abstraction
- Redis-disabled behavior
- basic frontend rendering
- basic Flutter application startup

---

# 20. Security Review

Before declaring Phase 0 complete, check:

- secrets
- authentication
- authorization
- CORS
- headers
- file uploads
- logs
- token storage
- environment variables
- dependency vulnerabilities
- Docker user
- database exposure
- S3 access
- audit logging

---

# 21. Final Phase 0 Deliverable

At the end, provide:

1. Architecture summary
2. Repository tree
3. Environment matrix
4. Authentication design
5. RBAC matrix
6. MongoDB foundation schema
7. API convention
8. S3 strategy
9. Redis strategy
10. Web architecture
11. Flutter architecture
12. Docker setup
13. CI/CD setup
14. Security checklist
15. Test results
16. Known limitations
17. Decisions requiring approval
18. Updated PRODUCT_BACKLOG.md
19. Updated DEVELOPMENT_HISTORY.md

---

# 22. Stop Conditions

Do not declare Phase 0 complete if:

- the application does not boot
- authentication foundation is broken
- unauthorized API access is possible
- environment configuration is unclear
- database connection is unstable
- frontend cannot communicate with backend
- mobile API foundation is broken
- Docker build fails
- CI pipeline is broken
- secrets are committed
- documentation contradicts implementation
- major architectural decisions are undocumented

The goal is a stable foundation, not a large number of superficial files.

---

# 23. Final Instruction

Work as a senior engineering team.

Prefer:

**clarity > cleverness**

**business correctness > feature count**

**security > convenience**

**maintainability > premature optimization**

**documented decisions > assumptions**

Do not silently change the product vision.
