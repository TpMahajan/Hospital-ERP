# Hospital ERP — Project Context

**Document Type:** Master Project Context / Single Source of Truth  
**Project:** Integrated Hospital ERP Platform  
**Status:** Foundation Definition  
**Version:** 1.0  
**Last Updated:** 2026-10-03

---

## 1. Purpose

This project is a production-grade, business-oriented Hospital ERP platform intended to unify the operational, clinical, financial, administrative, and patient-facing workflows of a hospital into one integrated ecosystem.

The platform is not a collection of disconnected CRUD modules. Every module must participate in a coherent hospital workflow, share authoritative data, respect RBAC, maintain auditability, and expose only the capabilities appropriate to each persona.

The system must support:

- Hospital administration
- Patient registration and master records
- OPD
- IPD/admissions
- EMR/EHR-style clinical records
- Doctor workflows
- Nursing workflows
- Laboratory
- Radiology
- Pharmacy
- Operation Theatre (OT)
- Beds, wards and rooms
- Billing and payments
- Insurance/TPA
- Inventory and procurement
- Staff/HR
- Accounting/reporting
- Notifications
- Patient portal/mobile app
- Operational analytics
- Audit and compliance
- Configurable roles and permissions
- Third-party integrations

The product must be designed so that additional hospitals, branches, departments, services and custom workflows can be added without rewriting the foundation.

---

## 2. Product Vision

### Vision

Create a unified digital operating system for hospitals where:

> A patient, their clinical journey, resources, money flow, staff actions, documents and operational events can be traced end-to-end from one consistent system of record.

### Product Principles

1. **Patient-centric:** The patient is the central business entity.
2. **Workflow-first:** Features must represent real hospital workflows, not isolated screens.
3. **Role-aware:** Users see and perform only what their role and permissions allow.
4. **Audit-first:** Important clinical, financial, administrative and security actions are traceable.
5. **Configurable:** Hospital-specific settings should be configuration wherever practical.
6. **Scalable:** Architecture must support growth in users, departments, branches and data.
7. **Secure-by-default:** Secrets, tokens, files, APIs and sensitive data must be protected.
8. **Observable:** Errors, performance, background jobs and critical workflows must be measurable.
9. **Mobile + Web parity:** Mobile is not a reduced afterthought; patient and selected staff workflows are first-class.
10. **Business continuity:** Critical workflows should degrade gracefully when optional infrastructure such as cache is unavailable.

---

## 3. Business Scope

### Core domains

- Organization/Hospital
- Branch/Facility
- Departments
- Users
- Roles & Permissions
- Patients
- Doctors
- Staff
- Appointments
- OPD encounters
- IPD admissions
- Wards
- Rooms
- Beds
- Nursing
- Clinical documentation
- Diagnoses
- Procedures
- Prescriptions
- Laboratory
- Radiology
- Operation Theatre
- Pharmacy
- Inventory
- Billing
- Payments
- Insurance/TPA
- Procurement
- HR/Staff management
- Finance/Accounting
- Notifications
- Documents
- Reports/Analytics
- Audit logs
- System configuration
- Integrations

---

## 4. Target Personas

The initial product must support the following high-level personas:

### Core operational personas

- Super Admin
- Hospital Admin
- Branch/Facility Admin
- Doctor
- Nurse
- Receptionist
- Lab Assistant / Lab Technician
- Radiology Technician / Radiologist
- Pharmacist
- OT Staff / OT Manager
- Billing Executive
- Accountant
- Inventory/Store Manager
- HR/Staff Manager

### External / patient personas

- Patient
- Patient Attendant/Guardian (where enabled)

### Optional personas

- Insurance/TPA Executive
- Procurement Officer
- Auditor
- Reporting/Management User
- Custom Hospital Role

The role list is a product concept, not a hard-coded limitation. Custom roles must be possible through permission composition.

---

## 5. Organizational Model

The system should be capable of representing:

Hospital Organization
→ Branch / Facility
→ Department
→ Unit / Ward / Service Area
→ Room
→ Bed / Resource

A user may belong to one or more organizational scopes depending on permissions.

Example:

- A hospital group can have multiple facilities.
- A doctor may work in multiple branches.
- A pharmacy may be branch-specific.
- Inventory may be centralized or branch-specific.
- Reporting may be hospital-wide or branch-restricted.

The authorization layer must therefore understand both **role permissions** and **organizational scope**.

---

## 6. Core Patient Journey

The platform should be designed around an end-to-end patient journey:

1. Patient registration
2. Patient identification / profile creation
3. Appointment or walk-in
4. Reception/check-in
5. Doctor consultation
6. Clinical notes
7. Diagnosis
8. Orders:
   - Laboratory
   - Radiology
   - Procedures
   - Pharmacy
9. Result/report generation
10. Prescription
11. Medicine dispensing
12. Admission if required
13. Bed/room allocation
14. Nursing care
15. OT scheduling/procedure if required
16. Billing
17. Payment / insurance
18. Discharge
19. Discharge summary
20. Follow-up
21. Patient access to reports/documents

Every stage must create traceable business events where appropriate.

---

## 7. System-of-Record Rules

Each major domain must have a clear source of truth.

Examples:

- Patient identity → Patient domain
- Appointment → Appointment domain
- Clinical encounter → Clinical/EMR domain
- Lab order/result → Laboratory domain
- Radiology order/report → Radiology domain
- Medicine stock → Inventory/Pharmacy domain
- Invoice → Billing domain
- Payment transaction → Payment domain
- Bed occupancy → Admission/Bed Management domain
- User permissions → Identity/RBAC domain
- Audit event → Audit domain

Other modules should reference the authoritative entity rather than maintaining conflicting copies.

---

## 8. Architecture Direction

### Frontend

#### Web

React + JavaScript + JSX.

The user-facing web platform should be modular and role-aware.

Potential web areas:

- Admin portal
- Doctor portal
- Nursing portal
- Reception portal
- Lab portal
- Radiology portal
- Pharmacy portal
- OT portal
- Billing/Accounts portal
- Inventory portal
- Management dashboards

The exact visibility is controlled by RBAC and organizational scope.

#### Mobile

Flutter for:

- iOS
- Android

The initial mobile strategy should prioritize:

- Patient app
- Patient appointments
- Reports/documents
- Prescriptions
- Notifications
- Billing/payment visibility
- Follow-up
- Selected staff workflows where business value justifies mobile use

---

## 9. Backend Direction

Backend:

- Node.js
- JavaScript
- REST API as the primary contract
- WebSocket/Socket.IO for real-time functionality where needed
- Background jobs for asynchronous work
- Centralized authentication/authorization
- Validation
- Error handling
- Audit logging
- File handling
- Integration adapters

The backend must be organized by business domains/modules rather than by an uncontrolled collection of routes.

Recommended logical layers:

1. API/HTTP layer
2. Authentication & authorization
3. Validation
4. Controllers
5. Application services
6. Domain/business logic
7. Data access/repositories
8. Integration adapters
9. Background jobs/events
10. Infrastructure

---

## 10. Database Direction

Initial database:

**MongoDB**

MongoDB is the selected starting point because the project requires flexible clinical, document, configuration and workflow structures.

However, database design must still be disciplined.

Requirements:

- Explicit collection ownership
- Stable identifiers
- Reference strategy documented for every relationship
- Index strategy
- Unique constraints where applicable
- Soft-delete policy where required
- Audit fields
- Created/updated timestamps
- Tenant/organization scoping where applicable
- Transaction strategy for multi-document critical workflows
- Data retention policy

### Important MongoDB principle

Do not copy relational SQL JOIN thinking directly into MongoDB.

Instead document:

- Embedded vs referenced data
- Aggregation pipelines
- `$lookup` where justified
- Denormalized read models where justified
- Transaction boundaries
- Indexes

The original architecture diagram may show conceptual PK/FK-style relationships for business understanding, but the implementation document must translate them into MongoDB collections, ObjectId references, embedded documents, indexes and aggregation strategies.

---

## 11. File Storage

AWS S3 is the default object storage.

Use S3 for:

- Patient documents
- Lab reports
- Radiology reports
- Medical images where appropriate
- Prescriptions
- Discharge summaries
- Invoices
- Identity documents
- Hospital documents
- Staff documents
- Exported reports

Files must not be stored directly inside MongoDB unless there is a deliberate reason.

The backend should issue controlled upload/download access, preferably using short-lived signed URLs.

---

## 12. Real-Time Architecture

Use WebSockets / Socket.IO only where real-time behavior creates real business value.

Examples:

- New patient queue
- OPD token/queue updates
- Lab result availability
- OT status
- Bed status
- Emergency alerts
- Notifications
- Live operational dashboards
- Doctor/nurse task updates

Do not introduce sockets into ordinary CRUD workflows merely because sockets exist.

---

## 13. Redis Strategy

Redis is optional infrastructure.

The system must work correctly without Redis.

Redis may be activated for:

- Frequently accessed data
- Session/token support where appropriate
- Rate limiting
- Distributed locks
- Queue infrastructure
- Temporary state
- Real-time scaling support
- Expensive read caching

### Configurable cache policy

Caching must be controlled by backend configuration and measurable load/usage signals.

The backend may decide:

- Cache disabled
- Cache enabled for selected domains
- Cache TTL
- Cache invalidation policy
- Cache bypass for sensitive/real-time data

Do not implement an uncontrolled rule such as “high CPU = cache everything.”

Cache decisions must be explicit, observable and safe.

---

## 14. Containerization and Deployment

Docker is the standard packaging mechanism.

Expected deployment units may include:

- Web frontend
- API backend
- Worker/background processor
- Real-time service if separated
- Scheduled jobs
- Monitoring components

CI/CD should provide:

1. Source checkout
2. Dependency installation
3. Linting
4. Unit tests
5. Integration tests
6. Build
7. Docker image creation
8. Security checks
9. Deployment
10. Smoke test
11. Rollback capability

---

## 15. Security Foundation

Security is a first-class requirement.

Minimum foundation:

- Secure authentication
- Short-lived access tokens
- Refresh-token strategy
- Password hashing
- RBAC
- Organizational scoping
- API validation
- Rate limiting
- Secure headers
- CORS policy
- File upload validation
- MIME/type and size controls
- Malware scanning strategy where appropriate
- Encryption in transit
- Encryption at rest
- Secrets outside source code
- Audit logs
- Session/device management
- Failed-login controls
- Sensitive-action confirmation
- Backup/recovery strategy

Clinical and financial data must receive stronger controls than ordinary application metadata.

---

## 16. Auditability

Important actions should generate audit records.

Examples:

- Login/logout
- Permission changes
- Patient creation/update
- Clinical record changes
- Prescription changes
- Lab result approval
- Radiology report approval
- Billing adjustments
- Payment changes
- Refunds
- Inventory adjustments
- Medicine stock changes
- OT schedule changes
- Admission/discharge changes
- User creation/deactivation
- Configuration changes
- Data export/download

Audit records should answer:

- Who
- What
- When
- Where/session/device when appropriate
- Before/after where appropriate
- Why/reason when required

---

## 17. Business Rules

The system must distinguish:

### Configuration

Things the hospital can change without code:

- Hospital details
- Departments
- Services
- Consultation fees
- Tax configuration
- Appointment durations
- Working hours
- Ward/room setup
- Bed setup
- Notification templates
- Roles
- Permissions
- Numbering sequences
- Billing rules where safely configurable
- Inventory thresholds

### Product logic

Things controlled by the application:

- Authentication
- Authorization engine
- Audit engine
- Core patient workflow
- Data integrity
- Security
- Transaction handling
- Notification orchestration
- Integration contracts

---

## 18. UX Direction

The application should feel like a professional hospital operating system.

UX principles:

- Clear hierarchy
- Low cognitive load
- Fast search
- Keyboard-friendly web workflows
- Strong tables/filtering
- Status badges
- Contextual actions
- Consistent forms
- Clear validation
- Empty states
- Error states
- Loading states
- Confirmation for destructive actions
- Responsive layouts
- Accessibility
- Role-specific navigation

Do not build one giant dashboard that tries to show everything to everyone.

---

## 19. Non-Goals for Foundation

The foundation phase must not drift into:

- Random AI features
- Cosmetic animations before workflows exist
- Unnecessary microservices
- Premature Kubernetes complexity
- Over-engineered event sourcing
- Uncontrolled third-party integrations
- Features without a defined persona
- Duplicate versions of the same master data
- Screens that have no business workflow behind them

---

## 20. Decision Rules When Confused

When a developer is unsure about a feature, ask:

1. Which persona uses it?
2. Which business domain owns it?
3. What real hospital workflow does it support?
4. What is the source of truth?
5. What permissions are required?
6. What organization/branch scope applies?
7. Is this configuration or product logic?
8. Does it need real-time behavior?
9. Does it require an audit event?
10. Does it create/modify sensitive clinical or financial data?
11. What happens when the external integration fails?
12. What happens if Redis is unavailable?
13. What happens if the network is temporarily unavailable?
14. How is the action tested?
15. Does the feature belong in the current phase?

If these questions cannot be answered, the feature should not be implemented blindly.

---

## 21. Definition of Done

A feature is not complete merely because its UI works.

A production feature should have, where applicable:

- UI
- API
- Validation
- Authorization
- Data model
- Indexes
- Error handling
- Audit handling
- Loading/empty/error states
- Tests
- Security review
- Logging
- Documentation
- Mobile/web behavior where relevant
- Integration behavior
- Acceptance criteria
- Backward compatibility consideration

---

## 22. Master Development Philosophy

Build in this order:

**Foundation → Identity/RBAC → Master Data → Patient Core → Clinical Workflows → Diagnostics → Pharmacy/Inventory → OT/IPD → Billing/Finance → Integrations → Analytics → Hardening → Scale**

Never reverse the dependency chain without a documented reason.

The objective is to build a hospital platform that remains understandable to the team even after years of feature growth.
