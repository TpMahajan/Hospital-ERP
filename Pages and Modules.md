# Hospital ERP — Complete Pages & Navigation Blueprint

**Version:** 1.0  
**Purpose:** Exhaustive page inventory and information architecture  
**Last Updated:** 2026-10-03

---

# 1. Navigation Philosophy

The platform must use **role-aware navigation**.

A user must not receive a giant menu containing modules they cannot use.

Navigation is generated from:

```text
User
→ Assigned Role(s)
→ Permissions
→ Organization Scope
→ Facility/Branch Scope
→ Feature Flags / Configuration
→ Navigation
```

The page inventory below is the maximum product surface. Individual users see only the applicable subset.

---

# 2. Global Application Shell

## 2.1 Common Web Shell

Every authenticated web portal should support, where applicable:

- Hospital/branch selector
- Global search
- Notifications
- Tasks
- Help
- User profile
- Current role
- Current department
- Language preference
- Theme preference
- Session/security controls
- Breadcrumbs
- Page title
- Contextual actions
- Quick-create action
- Keyboard shortcuts
- Logout

## 2.2 Global Notification Center

Sections:

- All
- Unread
- Clinical
- Operational
- Billing
- Inventory
- System
- Security

Actions:

- Mark read
- Mark all read
- Open source record
- Notification preferences

---

# 3. Authentication Pages

- Login
- Forgot Password
- Reset Password
- Verify OTP
- MFA/2FA verification if enabled
- Device/session verification
- Account locked
- Account deactivated
- Session expired
- Change Password
- First Login Setup
- Privacy/terms acknowledgement

---

# 4. Patient Mobile App

## 4.1 Onboarding

- Splash
- Introduction
- Login
- Registration
- OTP Verification
- Profile Setup
- Consent
- Notification Permission
- Location Permission if needed

## 4.2 Home

Dashboard cards:

- Upcoming appointment
- Active prescriptions
- Recent reports
- Pending bills
- Notifications
- Follow-up
- Health/document shortcuts

## 4.3 Patient Profile

- Personal information
- Contact details
- Emergency contact
- Identification
- Insurance
- Medical information
- Consent/preferences

## 4.4 Appointments

- Appointment list
- Book appointment
- Doctor list
- Department list
- Doctor profile
- Available slots
- Appointment confirmation
- Appointment details
- Reschedule
- Cancel
- Appointment history
- Check-in where supported

## 4.5 Medical Records

- Medical history
- Diagnoses
- Visit history
- Clinical summaries
- Prescriptions
- Lab reports
- Radiology reports
- Discharge summaries
- Uploaded documents

## 4.6 Pharmacy

- Active prescriptions
- Prescription details
- Medicine information
- Dispensing status
- Refill/follow-up request where enabled

## 4.7 Billing

- Current bills
- Invoice details
- Payment status
- Payment history
- Online payment
- Receipts
- Refund status

## 4.8 Notifications

- Notifications
- Reminders
- Appointment alerts
- Report availability
- Billing alerts

## 4.9 Support

- Help center
- Contact hospital
- Feedback
- Emergency information
- Privacy
- Terms

---

# 5. Super Admin Web

## Dashboard

- Global hospitals
- Facilities
- Active users
- System health
- API health
- Storage usage
- Error rate
- Integration health
- Audit alerts
- Subscription/licensing if applicable

## Organizations

- Hospital list
- Create hospital
- Hospital details
- Facilities
- Departments
- Service configuration
- Organization status

## Global User Management

- Users
- Roles
- Permissions
- Role templates
- User sessions
- Login/security events

## Platform Configuration

- Feature flags
- Global settings
- Notification providers
- Storage configuration
- Cache configuration
- Integration configuration
- API keys/secrets references
- Numbering rules

## System Monitoring

- API metrics
- Database metrics
- Background jobs
- WebSocket connections
- Error logs
- Audit logs
- Health checks

---

# 6. Hospital Admin Portal

## 6.1 Admin Dashboard

The dashboard should be configurable and role-aware.

Potential widgets:

- OPD patients today
- IPD occupancy
- Available beds
- Pending lab orders
- Pending radiology reports
- OT schedule
- Pharmacy sales
- Pending bills
- Revenue
- Collections
- Outstanding payments
- Inventory alerts
- Low-stock medicines
- Staff attendance
- Critical operational alerts

## 6.2 Patient Management

- Patient list
- Register patient
- Patient profile
- Patient timeline
- Patient documents
- Medical history
- Insurance
- Emergency contacts
- Merge duplicate patients
- Archive/deactivate where permitted

## 6.3 Appointment Management

- Appointment calendar
- Appointment list
- Doctor schedule
- Department schedule
- Slot configuration
- Walk-in queue
- Token management
- Appointment settings

## 6.4 OPD

- OPD dashboard
- Queue
- Encounters
- Consultation status
- Doctor assignment
- Services
- OPD reports

## 6.5 IPD

- Admission dashboard
- Admissions
- Discharges
- Transfers
- Bed occupancy
- Ward management
- Room management
- Bed management
- Attendant information

## 6.6 Clinical/EMR

- Patient clinical timeline
- Clinical notes
- Diagnoses
- Procedures
- Care plans
- Allergies
- Vitals
- Prescriptions
- Clinical documents
- Discharge summaries

## 6.7 Laboratory

- Lab dashboard
- Orders
- Sample collection
- Sample tracking
- Test worklist
- Result entry
- Result verification
- Report generation
- Report history
- Test catalog
- Reference ranges
- Lab configuration

## 6.8 Radiology

- Radiology dashboard
- Orders
- Worklist
- Scheduling
- Modality management
- Image/report status
- Report drafting
- Report verification
- Report publishing
- Radiology catalog
- PACS/DICOM integration settings

## 6.9 Pharmacy

- Pharmacy dashboard
- Prescription queue
- Dispensing
- Medicine catalog
- Batches
- Expiry
- Stock
- Returns
- Suppliers
- Purchase orders
- Sales
- Pharmacy reports

## 6.10 Inventory

- Inventory dashboard
- Items
- Categories
- Warehouses/stores
- Stock
- Stock movements
- Purchase requests
- Purchase orders
- Goods receipt
- Transfers
- Adjustments
- Low-stock alerts
- Expiry alerts
- Suppliers

## 6.11 OT

- OT dashboard
- OT schedule
- Procedure requests
- Surgery calendar
- OT rooms
- OT resources
- Staff allocation
- Pre-op checklist
- Intra-op record
- Post-op record
- Consumables
- OT reports

## 6.12 Billing & Finance

- Billing dashboard
- Invoices
- Estimates
- Payments
- Refunds
- Discounts
- Taxes
- Service pricing
- Outstanding balances
- Daily collections
- Cash/online payment reconciliation
- Financial reports

## 6.13 Insurance / TPA

- Insurance providers
- Patient insurance
- Eligibility
- Pre-authorization
- Claims
- Claim status
- Claim documents
- Settlement
- Reconciliation

## 6.14 HR & Staff

- Staff list
- Staff profile
- Departments
- Designations
- Shifts
- Rosters
- Attendance
- Leave
- Credentials
- Staff documents

## 6.15 Reports & Analytics

### Clinical

- OPD trends
- IPD trends
- Diagnosis trends
- Procedure trends
- Lab volume
- Radiology volume
- Pharmacy volume

### Operational

- Bed occupancy
- Average length of stay
- Doctor utilization
- Appointment utilization
- OT utilization
- Lab turnaround time
- Radiology turnaround time

### Financial

- Revenue
- Collections
- Outstanding
- Department revenue
- Service revenue
- Payment-method breakdown
- Refunds
- Insurance receivables

### Inventory

- Stock valuation
- Consumption
- Expiry
- Low stock
- Purchase trends

---

# 7. Doctor Portal

## Dashboard

- Today's appointments
- Queue
- Pending tasks
- Recent patients
- Pending reports
- Follow-ups
- Alerts

## Patient Workflow

- Patient search
- Patient profile
- Timeline
- Consultation
- Vitals
- Clinical notes
- Diagnosis
- Prescription
- Lab orders
- Radiology orders
- Procedures
- Care plan
- Follow-up

## IPD

- Assigned patients
- Ward rounds
- Progress notes
- Orders
- Nursing notes view
- Discharge summary

## OT

- Assigned procedures
- Surgery details
- Pre-op review
- Operative notes
- Post-op instructions

## Reports

- Clinical reports
- Patient history
- Doctor activity

---

# 8. Nurse Portal

- Nursing dashboard
- Assigned ward
- Patient list
- Bed list
- Vitals
- Nursing notes
- Medication schedule
- Medication administration
- Care tasks
- Intake/output
- Patient transfer
- Escalations
- Doctor instructions
- Discharge preparation

---

# 9. Reception Portal

- Reception dashboard
- Register patient
- Patient search
- Appointment booking
- Walk-in registration
- Queue/token
- Check-in
- Check-out
- Basic billing
- Payment receipt
- Appointment rescheduling
- Patient communication

Reception must not expose unrestricted clinical editing.

---

# 10. Laboratory Portal

- Lab dashboard
- Pending orders
- Sample collection
- Sample accession
- Sample tracking
- Test worklist
- Result entry
- Result verification
- Abnormal result alerts
- Report generation
- Report publishing
- Test catalog
- Sample types
- Reference ranges
- Equipment integration
- Lab reports

---

# 11. Radiology Portal

- Radiology dashboard
- Order queue
- Appointment scheduling
- Modality worklist
- Technician workflow
- Image status
- Report drafting
- Report verification
- Report publishing
- PACS/DICOM
- Radiologist worklist
- Radiology reports

---

# 12. Pharmacist Portal

- Pharmacy dashboard
- Prescription queue
- Prescription verification
- Dispensing
- Partial dispensing
- Medicine substitution rules if enabled
- Batch selection
- Expiry checking
- Returns
- Stock view
- Purchase requests
- Pharmacy billing
- Reports

---

# 13. OT Portal

- OT dashboard
- Daily schedule
- OT rooms
- Surgery queue
- Patient checklist
- Staff assignment
- Equipment/resource allocation
- Pre-op checklist
- Intra-op documentation
- Consumables
- Post-op status
- OT utilization reports

---

# 14. Billing Portal

- Billing dashboard
- Patient billing
- Invoice creation
- Service selection
- Package management
- Discounts
- Taxes
- Payments
- Receipts
- Refunds
- Outstanding
- Insurance/TPA
- Reconciliation

---

# 15. Accountant Portal

- Finance dashboard
- Revenue
- Collections
- Expenses
- Payment reconciliation
- Refunds
- Tax reports
- Financial exports
- Department reports
- Accounting integration

---

# 16. Inventory Manager Portal

- Inventory dashboard
- Stock
- Purchase requests
- Purchase orders
- Goods receipt
- Transfers
- Adjustments
- Stock counts
- Expiry
- Suppliers
- Reorder levels
- Inventory reports

---

# 17. HR Portal

- HR dashboard
- Staff
- Departments
- Designations
- Shifts
- Attendance
- Leave
- Credentials
- Staff documents
- HR reports

---

# 18. Settings — Complete Structure

## Hospital Settings

- Hospital profile
- Logo/branding
- Address
- Contact
- Legal details
- Registration details
- Working hours

## Facility Settings

- Branches
- Floors
- Wards
- Rooms
- Beds
- OT rooms
- Departments

## Clinical Settings

- Diagnoses
- Procedures
- Clinical templates
- Prescription templates
- Vital types
- Care-plan templates

## Lab Settings

- Test catalog
- Sample types
- Reference ranges
- Report templates
- Result units
- Lab equipment

## Radiology Settings

- Modality types
- Report templates
- PACS configuration
- DICOM configuration

## Pharmacy Settings

- Medicine catalog
- Categories
- Units
- Tax rules
- Dispensing rules
- Stock thresholds

## Billing Settings

- Service catalog
- Price lists
- Packages
- Taxes
- Discounts
- Invoice numbering
- Payment methods

## OT Settings

- OT rooms
- Procedures
- Resources
- Checklists
- Scheduling rules

## Notification Settings

- Email
- SMS
- WhatsApp
- Push
- Templates
- Trigger rules
- Escalation rules

## Security Settings

- Password policy
- MFA
- Session policy
- Device policy
- Login policy
- IP restrictions if enabled
- Audit settings

## RBAC Settings

- Roles
- Permissions
- Role assignments
- Custom roles
- Scope restrictions

## Integration Settings

- Payment gateway
- SMS provider
- Email provider
- WhatsApp
- Insurance/TPA
- PACS/DICOM
- Lab equipment
- Accounting software
- Government/health integrations

## Storage Settings

- S3 configuration reference
- File limits
- Allowed file types
- Retention rules

## System Settings

- Feature flags
- Cache policy
- Real-time configuration
- Background job configuration
- Data retention
- Export settings

---

# 19. Audit & Compliance Pages

- Audit dashboard
- User activity
- Security events
- Patient record access
- Clinical change history
- Billing change history
- Inventory change history
- Permission changes
- Data exports
- File access
- Login history

---

# 20. Search

Global search should support permission-aware search across:

- Patients
- Appointments
- Doctors
- Staff
- Admissions
- Lab orders
- Radiology orders
- Prescriptions
- Medicines
- Invoices
- Payments
- Inventory items

Search results must never expose records outside the user's authorization scope.

---

# 21. Error / System Pages

The application must explicitly design:

- 400
- 401
- 403
- 404
- 409
- 422
- 429
- 500
- 502/503
- Maintenance
- Offline/network error
- Session expired
- Permission denied
- Feature unavailable

---

# 22. Page Completion Rule

A page is not considered complete unless it defines:

- Purpose
- Persona
- Permission
- Data source
- API endpoints
- Primary actions
- Secondary actions
- Validation
- Empty state
- Loading state
- Error state
- Audit requirement
- Related pages
- Mobile behavior if applicable

This page inventory is the navigation contract for the product. New pages should be added through the product backlog rather than silently appearing during implementation.
