# Hospital ERP — Technology Stack

**Version:** 1.0  
**Status:** Baseline Technology Decision  
**Last Updated:** 2026-10-03

---

## 1. Stack Summary

| Layer | Technology | Purpose |
|---|---|---|
| Web Frontend | React | Hospital/admin/staff web application |
| Web Language | JavaScript | Application logic |
| UI Syntax | JSX | XML-like component syntax used by React |
| Mobile | Flutter | iOS + Android |
| Mobile Language | Dart | Flutter application development |
| Backend Runtime | Node.js | API and backend execution |
| Backend Language | JavaScript | Services/business logic |
| API | REST | Primary frontend/backend contract |
| Real-Time | WebSocket / Socket.IO | Live updates where required |
| Database | MongoDB | Primary application database |
| Object Storage | AWS S3 | Documents, images and files |
| Cache/Infra Optional | Redis | Cache, rate limits, locks, queues, temporary state |
| Containers | Docker | Consistent packaging/deployment |
| CI/CD | GitHub Actions or equivalent | Automated build/test/deploy |
| Cloud | AWS | Primary cloud environment |
| Reverse Proxy / Edge | AWS Load Balancer / Nginx as appropriate | Traffic routing |
| Monitoring | CloudWatch + application monitoring | Logs, metrics, alerts |
| Source Control | Git | Version control |
| API Documentation | OpenAPI/Swagger | Contract documentation |

---

## 2. Important Clarification: React “XML”

For React, the intended approach is:

**React + JavaScript + JSX**

JSX looks similar to XML/HTML, but it is not a separate XML backend language. It is compiled/transformed into JavaScript.

Example:

```jsx
function PatientCard({ patient }) {
  return (
    <section>
      <h2>{patient.name}</h2>
      <span>{patient.patientId}</span>
    </section>
  );
}
```

The project should use `.jsx` for React components where appropriate.

---

## 3. Web Frontend

### Core

- React
- JavaScript
- JSX
- React Router
- Form/state management as selected during implementation
- API client abstraction
- WebSocket client
- Component library/design system

### Frontend requirements

- Role-based navigation
- Permission-aware actions
- Route guards
- Form validation
- Central error handling
- Loading states
- Empty states
- Responsive layouts
- Accessibility
- Search/filter/sort
- Data tables
- Charts
- Notifications
- File upload/download
- Session handling

### Frontend architectural rule

Do not put business authorization logic only in the frontend.

Frontend permissions are for UX visibility.

Backend authorization remains authoritative.

---

## 4. Mobile Application

Flutter will target:

- iOS
- Android

### Mobile responsibilities

Patient-focused:

- Login
- Registration/profile
- Appointments
- Doctor information
- Prescriptions
- Lab reports
- Radiology reports
- Documents
- Billing
- Payments
- Notifications
- Follow-up

Staff-focused mobile workflows may be added only when the workflow genuinely benefits from mobile access.

---

## 5. Backend

### Runtime

Node.js

### Language

JavaScript

### API

REST-first.

Suggested API organization:

```text
/api/v1/auth
/api/v1/users
/api/v1/roles
/api/v1/patients
/api/v1/appointments
/api/v1/opd
/api/v1/ipd
/api/v1/emr
/api/v1/labs
/api/v1/radiology
/api/v1/pharmacy
/api/v1/inventory
/api/v1/ot
/api/v1/billing
/api/v1/payments
/api/v1/insurance
/api/v1/reports
/api/v1/notifications
/api/v1/audit
/api/v1/settings
```

Exact routes are implementation details and should be finalized before coding each module.

---

## 6. Backend Logical Layers

```text
HTTP / Routes
     ↓
Authentication
     ↓
Authorization / RBAC
     ↓
Validation
     ↓
Controller
     ↓
Application Service
     ↓
Domain / Business Logic
     ↓
Repository / Data Access
     ↓
MongoDB
```

Cross-cutting services:

```text
Logging
Audit
Notifications
File Storage
Caching
Background Jobs
Metrics
Error Handling
Integrations
```

---

## 7. MongoDB

MongoDB is the primary database.

Expected collection families include:

- organizations
- facilities
- departments
- users
- roles
- permissions
- patients
- patient_contacts
- appointments
- encounters
- admissions
- wards
- rooms
- beds
- clinical_notes
- diagnoses
- procedures
- prescriptions
- prescription_items
- lab_orders
- lab_tests
- lab_results
- radiology_orders
- radiology_reports
- ot_schedules
- ot_procedures
- medicines
- inventory_items
- stock_movements
- invoices
- payments
- insurance_claims
- notifications
- documents
- audit_logs
- system_settings

Actual collection design must be reviewed per workflow before implementation.

---

## 8. MongoDB Design Rules

### Use references when

- Data is large
- Data changes independently
- Multiple workflows reuse the entity
- Relationship cardinality is high
- Access control differs
- Lifecycle differs

### Embed when

- Data is tightly owned by a parent
- It is read together
- It has bounded size
- It does not need independent lifecycle

### Index

Every production query pattern should have an intentional index strategy.

Common indexes:

- patientId
- hospitalId / organizationId
- branchId
- appointmentDate
- doctorId
- status
- createdAt
- invoiceNumber
- medicineId
- orderId

Never create indexes blindly; verify their query value and write cost.

---

## 9. S3

S3 is the object-storage layer.

Suggested logical prefixes:

```text
/hospitals/{hospitalId}/patients/{patientId}/documents/
/hospitals/{hospitalId}/patients/{patientId}/reports/
/hospitals/{hospitalId}/patients/{patientId}/prescriptions/
/hospitals/{hospitalId}/patients/{patientId}/billing/
/hospitals/{hospitalId}/staff/{staffId}/documents/
/hospitals/{hospitalId}/exports/
```

Use metadata in MongoDB to track:

- File ID
- Object key
- Original filename
- MIME type
- Size
- Owner
- Patient/record reference
- Uploaded by
- Created timestamp
- Retention status

---

## 10. Redis Policy

Redis is optional.

Environment configuration example:

```text
REDIS_ENABLED=true|false
CACHE_ENABLED=true|false
CACHE_DEFAULT_TTL=...
RATE_LIMIT_ENABLED=true|false
QUEUE_ENABLED=true|false
```

The backend must have graceful behavior when Redis is disabled or unavailable.

Example:

```text
Request
  ↓
Cache policy
  ├── Cache disabled → MongoDB
  ├── Cache miss → MongoDB → optionally populate cache
  └── Cache hit → return cached response
```

Never cache sensitive information without an explicit data classification and invalidation strategy.

---

## 11. Real-Time

Use Socket.IO/WebSockets for:

- Queue changes
- Bed status
- Lab result events
- Notifications
- OT status
- Emergency events
- Operational dashboards

Use ordinary REST for normal create/read/update/delete operations unless real-time behavior is genuinely required.

---

## 12. Authentication

Expected model:

```text
Login
  ↓
Credential verification
  ↓
Access token
  ↓
Refresh-token/session mechanism
  ↓
Authenticated API request
  ↓
RBAC + organization scope
```

Requirements:

- Secure password hashing
- Token expiry
- Refresh strategy
- Logout/revocation strategy
- Device/session visibility where required
- Rate limiting
- Login auditing

---

## 13. Authorization

Authorization must evaluate:

```text
User
+
Role(s)
+
Permission(s)
+
Organization
+
Facility/Branch
+
Department
+
Resource ownership/scope
```

Example:

A doctor may have permission to read clinical records, but only for patients/encounters within the allowed organizational scope.

---

## 14. Background Processing

Use background jobs for tasks that should not block user requests.

Examples:

- Report generation
- Email
- SMS/WhatsApp dispatch
- File processing
- Large exports
- Data synchronization
- Scheduled reminders
- Analytics aggregation
- Integration retries

Redis-backed queues may be used if Redis is enabled and justified.

---

## 15. Docker

Expected containers may include:

```text
hospital-web
hospital-api
hospital-worker
hospital-realtime   (only if separated)
```

MongoDB and Redis should generally be managed according to the chosen environment rather than automatically bundled into the production application container stack.

---

## 16. CI/CD

Pipeline stages:

```text
Commit
 ↓
Lint
 ↓
Unit Tests
 ↓
Integration Tests
 ↓
Security / Dependency Checks
 ↓
Build
 ↓
Docker Build
 ↓
Push Image
 ↓
Deploy
 ↓
Health Check
 ↓
Smoke Test
 ↓
Release
```

A failed deployment must not silently replace a healthy production version.

---

## 17. AWS Direction

Initial cloud building blocks:

- EC2 or container compute
- S3
- MongoDB hosting/service
- Load Balancer where required
- Route 53
- CloudWatch
- IAM
- Secrets Manager / Parameter Store
- Backup strategy
- CDN where justified

AWS service selection should remain cost-aware.

Do not introduce expensive infrastructure simply because it is technically available.

---

## 18. Environments

At minimum:

```text
Development
Staging
Production
```

Optional:

```text
QA
UAT
```

Environment configuration must never be committed with secrets.

---

## 19. Observability

Every production service should provide:

- Structured logs
- Request IDs
- Error tracking
- API latency
- Database latency
- Authentication events
- Background-job metrics
- Cache hit/miss metrics
- WebSocket connection metrics
- Resource metrics

Critical alerts should be actionable rather than noisy.

---

## 20. Testing Strategy

### Unit

Business logic and utilities.

### Integration

API + database + authentication + authorization.

### Workflow

End-to-end hospital workflows.

### Security

Authentication, authorization, upload controls, rate limits, secrets.

### Mobile

Critical patient workflows.

### Regression

Every release must protect already-completed workflows.

---

## 21. Technology Decision Rule

Adding a new technology requires documenting:

1. Problem
2. Benefit
3. Operational cost
4. Security impact
5. Team learning cost
6. Failure mode
7. Rollback/removal strategy

This prevents technology sprawl.

---

## 22. Baseline Stack Decision

The baseline is intentionally simple:

**React + JavaScript/JSX + Flutter + Node.js + JavaScript + MongoDB + S3 + Docker + CI/CD + WebSockets + optional Redis + AWS**

This stack should remain stable through the foundation phase unless a documented architectural decision changes it.
