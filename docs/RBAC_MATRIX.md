# RBAC Matrix

> **Generated** by `npm run docs:rbac` from `packages/shared/src/permissions.js` and
> `packages/shared/src/role-templates.js`. Do not edit by hand — CI fails if it is stale.
>
> These are **proposed starting templates** pending product sign-off (see `docs/DECISIONS_PENDING.md`).
> Hospitals customise by cloning a template into an organization-owned custom role.

## How to read it

- `●` the role holds **every** permission in that domain · `n/m` holds n of m · `·` none.
- Permissions are granted **per assignment scope** (platform / organization / facility / department),
  so the same role can apply to one facility for one user and a whole organization for another.
- **Active** permissions are enforced by an endpoint that exists in Phase 0; **reserved** ones are in the
  catalog so roles can be composed now and are enforced when the owning module ships.

Catalog: **150** permissions in **33** domains · **18** system role templates.

## Role × domain

| Role | Default scope | organization | facility | department | user | role | permission | session | audit | settings | file | patient | schedule | appointment | opd | queue | encounter | clinical | vitals | diagnosis | prescription | diagnostic | lab | radiology | pharmacy | inventory | ipd | ot | billing | insurance | hr | notification | report | self |
|---|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| **Super Admin** (`super_admin`) | platform | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● | ● |
| **Hospital Admin** (`hospital_admin`) | organization | 2/4 | ● | ● | ● | ● | ● | ● | ● | ● | 1/3 | 1/6 | ● | 1/5 | 1/3 | 1/2 | 1/4 | · | · | · | · | 2/8 | · | · | · | · | · | · | · | · | · | 1/2 | ● | · |
| **Facility Admin** (`facility_admin`) | facility | · | 2/4 | ● | 4/5 | 2/5 | ● | ● | 1/2 | 1/2 | · | · | ● | 1/5 | 1/3 | 1/2 | 1/4 | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | 4/5 | · |
| **Doctor** (`doctor`) | facility | · | · | · | · | · | · | · | · | · | · | 1/6 | 1/2 | 2/5 | 1/3 | ● | ● | ● | ● | ● | ● | 7/8 | · | · | 1/7 | · | 5/8 | 3/4 | · | · | · | 1/2 | · | · |
| **Nurse** (`nurse`) | department | · | · | · | · | · | · | · | · | · | · | 1/6 | · | 1/5 | 1/3 | ● | 1/4 | · | ● | · | 1/2 | 2/8 | 2/7 | · | · | · | 4/8 | · | · | · | · | 1/2 | · | · |
| **Receptionist** (`receptionist`) | facility | · | · | · | · | · | · | · | · | · | · | 3/6 | 1/2 | ● | ● | ● | 1/4 | · | · | · | · | · | · | · | · | · | · | · | 4/12 | · | · | 1/2 | · | · |
| **Lab Technician** (`lab_technician`) | facility | · | · | · | · | · | · | · | · | · | · | 1/6 | · | · | · | · | · | · | · | · | · | 1/8 | 5/7 | · | · | · | · | · | · | · | · | 1/2 | · | · |
| **Lab Verifier / Pathologist** (`lab_verifier`) | facility | · | · | · | · | · | · | · | · | · | · | 1/6 | · | · | · | · | · | · | · | · | · | 1/8 | 4/7 | · | · | · | · | · | · | · | · | 1/2 | · | · |
| **Radiology Technician** (`radiology_technician`) | facility | · | · | · | · | · | · | · | · | · | · | 1/6 | · | · | · | · | · | · | · | · | · | 1/8 | · | 3/6 | · | · | · | · | · | · | · | 1/2 | · | · |
| **Radiologist** (`radiologist`) | facility | · | · | · | · | · | · | · | · | · | · | 1/6 | · | · | · | · | · | · | · | · | · | 1/8 | · | 5/6 | · | · | · | · | · | · | · | 1/2 | · | · |
| **Pharmacist** (`pharmacist`) | facility | · | · | · | · | · | · | · | · | · | · | 1/6 | · | · | · | · | · | · | · | · | 1/2 | · | · | · | ● | 4/7 | · | · | · | · | · | 1/2 | · | · |
| **OT Staff / OT Manager** (`ot_manager`) | facility | · | · | · | · | · | · | · | · | · | · | 1/6 | · | · | · | · | · | · | · | · | · | · | · | · | · | 1/7 | 1/8 | ● | · | · | · | 1/2 | · | · |
| **Billing Executive** (`billing_executive`) | facility | · | · | · | · | · | · | · | · | · | · | 1/6 | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | 10/12 | ● | · | 1/2 | · | · |
| **Accountant** (`accountant`) | organization | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | 5/12 | 1/5 | · | 1/2 | 2/5 | · |
| **Inventory / Store Manager** (`inventory_manager`) | facility | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | 1/7 | ● | · | · | · | · | · | 1/2 | 1/5 | · |
| **HR / Staff Manager** (`hr_manager`) | organization | · | 1/4 | 1/4 | 1/5 | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | ● | 1/2 | · | · |
| **Auditor** (`auditor`) | organization | · | · | · | · | 1/5 | ● | 1/2 | ● | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | ● | · |
| **Patient** (`patient`) | organization | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | · | 1/2 | · | ● |

## Permission catalog

| Permission | Status | Phase | Roles that hold it |
|---|---|:-:|---|
| `organization.read` | **active** | 1 | `hospital_admin` |
| `organization.create` | **active** | 1 | _super_admin only_ |
| `organization.update` | **active** | 1 | `hospital_admin` |
| `organization.deactivate` | **active** | 1 | _super_admin only_ |
| `facility.read` | **active** | 1 | `hospital_admin`, `facility_admin`, `hr_manager` |
| `facility.create` | **active** | 1 | `hospital_admin` |
| `facility.update` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `facility.deactivate` | **active** | 1 | `hospital_admin` |
| `department.read` | **active** | 1 | `hospital_admin`, `facility_admin`, `hr_manager` |
| `department.create` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `department.update` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `department.deactivate` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `user.read` | **active** | 1 | `hospital_admin`, `facility_admin`, `hr_manager` |
| `user.create` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `user.update` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `user.deactivate` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `user.reset_password` | **active** | 1 | `hospital_admin` |
| `role.read` | **active** | 1 | `hospital_admin`, `facility_admin`, `auditor` |
| `role.create` | **active** | 1 | `hospital_admin` |
| `role.update` | **active** | 1 | `hospital_admin` |
| `role.delete` | **active** | 1 | `hospital_admin` |
| `role.assign` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `permission.read` | **active** | 1 | `hospital_admin`, `facility_admin`, `auditor` |
| `session.read` | **active** | 1 | `hospital_admin`, `facility_admin`, `auditor` |
| `session.revoke` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `audit.read` | **active** | 1 | `hospital_admin`, `facility_admin`, `auditor` |
| `audit.export` | reserved | 1 | `hospital_admin`, `auditor` |
| `settings.read` | **active** | 1 | `hospital_admin`, `facility_admin` |
| `settings.update` | **active** | 1 | `hospital_admin` |
| `file.read` | **active** | 2 | `hospital_admin` |
| `file.upload` | **active** | 2 | _super_admin only_ |
| `file.delete` | **active** | 2 | _super_admin only_ |
| `patient.read` | **active** | 2 | `hospital_admin`, `doctor`, `nurse`, `receptionist`, `lab_technician`, `lab_verifier`, `radiology_technician`, `radiologist`, `pharmacist`, `ot_manager`, `billing_executive` |
| `patient.create` | **active** | 2 | `receptionist` |
| `patient.update` | **active** | 2 | `receptionist` |
| `patient.archive` | **active** | 2 | _super_admin only_ |
| `patient.merge` | **active** | 2 | _super_admin only_ |
| `patient.export` | reserved | 2 | _super_admin only_ |
| `schedule.read` | **active** | 3 | `hospital_admin`, `facility_admin`, `doctor`, `receptionist` |
| `schedule.manage` | **active** | 3 | `hospital_admin`, `facility_admin` |
| `appointment.read` | **active** | 3 | `hospital_admin`, `facility_admin`, `doctor`, `nurse`, `receptionist` |
| `appointment.create` | **active** | 3 | `receptionist` |
| `appointment.update` | **active** | 3 | `doctor`, `receptionist` |
| `appointment.cancel` | **active** | 3 | `receptionist` |
| `appointment.manage` | **active** | 3 | `receptionist` |
| `opd.read` | **active** | 3 | `hospital_admin`, `facility_admin`, `doctor`, `nurse`, `receptionist` |
| `opd.register` | **active** | 3 | `receptionist` |
| `opd.checkin` | **active** | 3 | `receptionist` |
| `queue.read` | **active** | 3 | `hospital_admin`, `facility_admin`, `doctor`, `nurse`, `receptionist` |
| `queue.manage` | **active** | 3 | `doctor`, `nurse`, `receptionist` |
| `encounter.read` | **active** | 3 | `hospital_admin`, `facility_admin`, `doctor`, `nurse`, `receptionist` |
| `encounter.create` | **active** | 3 | `doctor` |
| `encounter.update` | **active** | 3 | `doctor` |
| `encounter.complete` | **active** | 3 | `doctor` |
| `clinical.read` | **active** | 3 | `doctor` |
| `clinical.write` | **active** | 3 | `doctor` |
| `clinical.order.read` | **active** | 3 | `doctor` |
| `clinical.order.create` | **active** | 3 | `doctor` |
| `clinical.order.cancel` | **active** | 3 | `doctor` |
| `vitals.read` | **active** | 3 | `doctor`, `nurse` |
| `vitals.write` | **active** | 3 | `doctor`, `nurse` |
| `diagnosis.read` | **active** | 3 | `doctor` |
| `diagnosis.write` | **active** | 3 | `doctor` |
| `prescription.read` | **active** | 3 | `doctor`, `nurse`, `pharmacist` |
| `prescription.write` | **active** | 3 | `doctor` |
| `diagnostic.catalog.read` | **active** | 4 | `hospital_admin`, `doctor`, `nurse`, `lab_technician`, `lab_verifier`, `radiology_technician`, `radiologist` |
| `diagnostic.catalog.manage` | **active** | 4 | `hospital_admin` |
| `diagnostic.order.read` | **active** | 4 | `doctor`, `nurse` |
| `diagnostic.order.create` | **active** | 4 | `doctor` |
| `diagnostic.order.update` | **active** | 4 | `doctor` |
| `diagnostic.order.cancel` | **active** | 4 | `doctor` |
| `diagnostic.result.read` | **active** | 4 | `doctor` |
| `diagnostic.result.review` | **active** | 4 | `doctor` |
| `lab.read` | **active** | 4 | `nurse`, `lab_technician`, `lab_verifier` |
| `lab.manage` | **active** | 4 | `lab_technician` |
| `lab.collect` | **active** | 4 | `nurse`, `lab_technician` |
| `lab.result.write` | **active** | 4 | `lab_technician` |
| `lab.result.verify` | **active** | 4 | `lab_verifier` |
| `lab.result.amend` | **active** | 4 | `lab_verifier` |
| `lab.report.read` | **active** | 4 | `lab_technician`, `lab_verifier` |
| `radiology.read` | **active** | 4 | `radiology_technician`, `radiologist` |
| `radiology.manage` | **active** | 4 | `radiology_technician` |
| `radiology.study.write` | **active** | 4 | `radiology_technician`, `radiologist` |
| `radiology.report.write` | **active** | 4 | `radiologist` |
| `radiology.report.verify` | **active** | 4 | `radiologist` |
| `radiology.report.amend` | **active** | 4 | `radiologist` |
| `pharmacy.medicine.read` | reserved | 7 | `pharmacist` |
| `pharmacy.medicine.manage` | reserved | 7 | `pharmacist` |
| `pharmacy.prescription.read` | reserved | 7 | `doctor`, `pharmacist` |
| `pharmacy.prescription.verify` | reserved | 7 | `pharmacist` |
| `pharmacy.dispense.read` | reserved | 7 | `pharmacist` |
| `pharmacy.dispense.create` | reserved | 7 | `pharmacist` |
| `pharmacy.stock.read` | reserved | 7 | `pharmacist`, `inventory_manager` |
| `inventory.item.read` | reserved | 7 | `pharmacist`, `ot_manager`, `inventory_manager` |
| `inventory.item.manage` | reserved | 7 | `inventory_manager` |
| `inventory.stock.read` | reserved | 7 | `pharmacist`, `inventory_manager` |
| `inventory.stock.adjust` | reserved | 7 | `inventory_manager` |
| `inventory.purchase.read` | reserved | 7 | `pharmacist`, `inventory_manager` |
| `inventory.purchase.create` | reserved | 7 | `pharmacist`, `inventory_manager` |
| `inventory.purchase.approve` | reserved | 7 | `inventory_manager` |
| `ipd.admission.read` | reserved | 8 | `doctor`, `nurse`, `ot_manager` |
| `ipd.admission.create` | reserved | 8 | `doctor` |
| `ipd.admission.update` | reserved | 8 | `doctor` |
| `ipd.admission.discharge` | reserved | 8 | `doctor` |
| `ipd.bed.read` | reserved | 8 | `nurse` |
| `ipd.bed.manage` | reserved | 8 | _super_admin only_ |
| `ipd.nursing.read` | reserved | 8 | `doctor`, `nurse` |
| `ipd.nursing.create` | reserved | 8 | `nurse` |
| `ot.schedule.read` | reserved | 9 | `doctor`, `ot_manager` |
| `ot.schedule.manage` | reserved | 9 | `ot_manager` |
| `ot.record.read` | reserved | 9 | `doctor`, `ot_manager` |
| `ot.record.create` | reserved | 9 | `doctor`, `ot_manager` |
| `billing.invoice.read` | reserved | 10 | `receptionist`, `billing_executive`, `accountant` |
| `billing.invoice.create` | reserved | 10 | `receptionist`, `billing_executive` |
| `billing.invoice.update` | reserved | 10 | `billing_executive` |
| `billing.invoice.cancel` | reserved | 10 | `billing_executive` |
| `billing.payment.read` | reserved | 10 | `receptionist`, `billing_executive`, `accountant` |
| `billing.payment.create` | reserved | 10 | `receptionist`, `billing_executive` |
| `billing.refund.read` | reserved | 10 | `billing_executive`, `accountant` |
| `billing.refund.create` | reserved | 10 | `billing_executive` |
| `billing.refund.approve` | reserved | 10 | `accountant` |
| `billing.discount.apply` | reserved | 10 | `billing_executive` |
| `billing.pricing.read` | reserved | 10 | `billing_executive`, `accountant` |
| `billing.pricing.manage` | reserved | 10 | _super_admin only_ |
| `insurance.claim.read` | reserved | 10 | `billing_executive`, `accountant` |
| `insurance.claim.create` | reserved | 10 | `billing_executive` |
| `insurance.claim.update` | reserved | 10 | `billing_executive` |
| `insurance.preauth.read` | reserved | 10 | `billing_executive` |
| `insurance.preauth.manage` | reserved | 10 | `billing_executive` |
| `hr.staff.read` | reserved | 11 | `hr_manager` |
| `hr.staff.manage` | reserved | 11 | `hr_manager` |
| `hr.attendance.read` | reserved | 11 | `hr_manager` |
| `hr.attendance.manage` | reserved | 11 | `hr_manager` |
| `hr.leave.read` | reserved | 11 | `hr_manager` |
| `hr.leave.approve` | reserved | 11 | `hr_manager` |
| `notification.read` | **active** | 3 | `doctor`, `nurse`, `receptionist`, `lab_technician`, `lab_verifier`, `radiology_technician`, `radiologist`, `pharmacist`, `ot_manager`, `billing_executive`, `accountant`, `inventory_manager`, `hr_manager`, `patient` |
| `notification.manage` | reserved | 12 | `hospital_admin` |
| `report.clinical.read` | reserved | 13 | `hospital_admin`, `facility_admin`, `auditor` |
| `report.operational.read` | reserved | 13 | `hospital_admin`, `facility_admin`, `auditor` |
| `report.financial.read` | reserved | 13 | `hospital_admin`, `facility_admin`, `accountant`, `auditor` |
| `report.inventory.read` | reserved | 13 | `hospital_admin`, `facility_admin`, `inventory_manager`, `auditor` |
| `report.export` | reserved | 13 | `hospital_admin`, `accountant`, `auditor` |
| `self.profile.read` | **active** | 2 | `patient` |
| `self.profile.update` | reserved | 2 | `patient` |
| `self.appointment.read` | **active** | 3 | `patient` |
| `self.diagnostic.read` | **active** | 4 | `patient` |
| `self.appointment.create` | reserved | 15 | `patient` |
| `self.appointment.cancel` | reserved | 15 | `patient` |
| `self.record.read` | **active** | 2 | `patient` |
| `self.billing.read` | reserved | 15 | `patient` |

## Role details

### Super Admin (`super_admin`)

Platform operator. Full access across all organizations.

Default scope: **platform** · 150 permissions

_Holds every permission in the catalog (platform-wide scope only)._

### Hospital Admin (`hospital_admin`)

Administers a hospital organization: structure, users, roles, configuration.

Default scope: **organization** · 43 permissions

- **appointment**: `appointment.read`
- **audit**: `audit.export`, `audit.read`
- **department**: `department.create`, `department.deactivate`, `department.read`, `department.update`
- **diagnostic**: `diagnostic.catalog.manage`, `diagnostic.catalog.read`
- **encounter**: `encounter.read`
- **facility**: `facility.create`, `facility.deactivate`, `facility.read`, `facility.update`
- **file**: `file.read`
- **notification**: `notification.manage`
- **opd**: `opd.read`
- **organization**: `organization.read`, `organization.update`
- **patient**: `patient.read`
- **permission**: `permission.read`
- **queue**: `queue.read`
- **report**: `report.clinical.read`, `report.export`, `report.financial.read`, `report.inventory.read`, `report.operational.read`
- **role**: `role.assign`, `role.create`, `role.delete`, `role.read`, `role.update`
- **schedule**: `schedule.manage`, `schedule.read`
- **session**: `session.read`, `session.revoke`
- **settings**: `settings.read`, `settings.update`
- **user**: `user.create`, `user.deactivate`, `user.read`, `user.reset_password`, `user.update`

### Facility Admin (`facility_admin`)

Administers a single branch/facility.

Default scope: **facility** · 27 permissions

- **appointment**: `appointment.read`
- **audit**: `audit.read`
- **department**: `department.create`, `department.deactivate`, `department.read`, `department.update`
- **encounter**: `encounter.read`
- **facility**: `facility.read`, `facility.update`
- **opd**: `opd.read`
- **permission**: `permission.read`
- **queue**: `queue.read`
- **report**: `report.clinical.read`, `report.financial.read`, `report.inventory.read`, `report.operational.read`
- **role**: `role.assign`, `role.read`
- **schedule**: `schedule.manage`, `schedule.read`
- **session**: `session.read`, `session.revoke`
- **settings**: `settings.read`
- **user**: `user.create`, `user.deactivate`, `user.read`, `user.update`

### Doctor (`doctor`)

Consults patients, documents care, and places clinical orders.

Default scope: **facility** · 39 permissions

- **appointment**: `appointment.read`, `appointment.update`
- **clinical**: `clinical.order.cancel`, `clinical.order.create`, `clinical.order.read`, `clinical.read`, `clinical.write`
- **diagnosis**: `diagnosis.read`, `diagnosis.write`
- **diagnostic**: `diagnostic.catalog.read`, `diagnostic.order.cancel`, `diagnostic.order.create`, `diagnostic.order.read`, `diagnostic.order.update`, `diagnostic.result.read`, `diagnostic.result.review`
- **encounter**: `encounter.complete`, `encounter.create`, `encounter.read`, `encounter.update`
- **ipd**: `ipd.admission.create`, `ipd.admission.discharge`, `ipd.admission.read`, `ipd.admission.update`, `ipd.nursing.read`
- **notification**: `notification.read`
- **opd**: `opd.read`
- **ot**: `ot.record.create`, `ot.record.read`, `ot.schedule.read`
- **patient**: `patient.read`
- **pharmacy**: `pharmacy.prescription.read`
- **prescription**: `prescription.read`, `prescription.write`
- **queue**: `queue.manage`, `queue.read`
- **schedule**: `schedule.read`
- **vitals**: `vitals.read`, `vitals.write`

### Nurse (`nurse`)

Ward and bedside care: vitals, nursing notes, medication administration.

Default scope: **department** · 18 permissions

- **appointment**: `appointment.read`
- **diagnostic**: `diagnostic.catalog.read`, `diagnostic.order.read`
- **encounter**: `encounter.read`
- **ipd**: `ipd.admission.read`, `ipd.bed.read`, `ipd.nursing.create`, `ipd.nursing.read`
- **lab**: `lab.collect`, `lab.read`
- **notification**: `notification.read`
- **opd**: `opd.read`
- **patient**: `patient.read`
- **prescription**: `prescription.read`
- **queue**: `queue.manage`, `queue.read`
- **vitals**: `vitals.read`, `vitals.write`

### Receptionist (`receptionist`)

Registration, appointments, check-in and basic billing. No clinical editing.

Default scope: **facility** · 20 permissions

- **appointment**: `appointment.cancel`, `appointment.create`, `appointment.manage`, `appointment.read`, `appointment.update`
- **billing**: `billing.invoice.create`, `billing.invoice.read`, `billing.payment.create`, `billing.payment.read`
- **encounter**: `encounter.read`
- **notification**: `notification.read`
- **opd**: `opd.checkin`, `opd.read`, `opd.register`
- **patient**: `patient.create`, `patient.read`, `patient.update`
- **queue**: `queue.manage`, `queue.read`
- **schedule**: `schedule.read`

### Lab Technician (`lab_technician`)

Collects and receives specimens, processes them and enters results. Cannot verify.

Default scope: **facility** · 8 permissions

- **diagnostic**: `diagnostic.catalog.read`
- **lab**: `lab.collect`, `lab.manage`, `lab.read`, `lab.report.read`, `lab.result.write`
- **notification**: `notification.read`
- **patient**: `patient.read`

### Lab Verifier / Pathologist (`lab_verifier`)

Verifies (and, with a reason, amends) laboratory results. Does not collect specimens.

Default scope: **facility** · 7 permissions

- **diagnostic**: `diagnostic.catalog.read`
- **lab**: `lab.read`, `lab.report.read`, `lab.result.amend`, `lab.result.verify`
- **notification**: `notification.read`
- **patient**: `patient.read`

### Radiology Technician (`radiology_technician`)

Receives imaging orders, schedules and performs studies. Does not report.

Default scope: **facility** · 6 permissions

- **diagnostic**: `diagnostic.catalog.read`
- **notification**: `notification.read`
- **patient**: `patient.read`
- **radiology**: `radiology.manage`, `radiology.read`, `radiology.study.write`

### Radiologist (`radiologist`)

Interprets studies, writes and verifies radiology reports.

Default scope: **facility** · 8 permissions

- **diagnostic**: `diagnostic.catalog.read`
- **notification**: `notification.read`
- **patient**: `patient.read`
- **radiology**: `radiology.read`, `radiology.report.amend`, `radiology.report.verify`, `radiology.report.write`, `radiology.study.write`

### Pharmacist (`pharmacist`)

Verifies prescriptions, dispenses medicines, manages pharmacy stock.

Default scope: **facility** · 14 permissions

- **inventory**: `inventory.item.read`, `inventory.purchase.create`, `inventory.purchase.read`, `inventory.stock.read`
- **notification**: `notification.read`
- **patient**: `patient.read`
- **pharmacy**: `pharmacy.dispense.create`, `pharmacy.dispense.read`, `pharmacy.medicine.manage`, `pharmacy.medicine.read`, `pharmacy.prescription.read`, `pharmacy.prescription.verify`, `pharmacy.stock.read`
- **prescription**: `prescription.read`

### OT Staff / OT Manager (`ot_manager`)

Schedules theatres, allocates resources, records OT documentation.

Default scope: **facility** · 8 permissions

- **inventory**: `inventory.item.read`
- **ipd**: `ipd.admission.read`
- **notification**: `notification.read`
- **ot**: `ot.record.create`, `ot.record.read`, `ot.schedule.manage`, `ot.schedule.read`
- **patient**: `patient.read`

### Billing Executive (`billing_executive`)

Creates invoices, collects payments, handles insurance paperwork.

Default scope: **facility** · 17 permissions

- **billing**: `billing.discount.apply`, `billing.invoice.cancel`, `billing.invoice.create`, `billing.invoice.read`, `billing.invoice.update`, `billing.payment.create`, `billing.payment.read`, `billing.pricing.read`, `billing.refund.create`, `billing.refund.read`
- **insurance**: `insurance.claim.create`, `insurance.claim.read`, `insurance.claim.update`, `insurance.preauth.manage`, `insurance.preauth.read`
- **notification**: `notification.read`
- **patient**: `patient.read`

### Accountant (`accountant`)

Financial oversight: reconciliation, refund approval, financial reporting.

Default scope: **organization** · 9 permissions

- **billing**: `billing.invoice.read`, `billing.payment.read`, `billing.pricing.read`, `billing.refund.approve`, `billing.refund.read`
- **insurance**: `insurance.claim.read`
- **notification**: `notification.read`
- **report**: `report.export`, `report.financial.read`

### Inventory / Store Manager (`inventory_manager`)

Stock, procurement and goods receipt.

Default scope: **facility** · 10 permissions

- **inventory**: `inventory.item.manage`, `inventory.item.read`, `inventory.purchase.approve`, `inventory.purchase.create`, `inventory.purchase.read`, `inventory.stock.adjust`, `inventory.stock.read`
- **notification**: `notification.read`
- **pharmacy**: `pharmacy.stock.read`
- **report**: `report.inventory.read`

### HR / Staff Manager (`hr_manager`)

Staff records, rosters, attendance and leave.

Default scope: **organization** · 10 permissions

- **department**: `department.read`
- **facility**: `facility.read`
- **hr**: `hr.attendance.manage`, `hr.attendance.read`, `hr.leave.approve`, `hr.leave.read`, `hr.staff.manage`, `hr.staff.read`
- **notification**: `notification.read`
- **user**: `user.read`

### Auditor (`auditor`)

Read-only access to audit trails and reports. Cannot change anything.

Default scope: **organization** · 10 permissions

- **audit**: `audit.export`, `audit.read`
- **permission**: `permission.read`
- **report**: `report.clinical.read`, `report.export`, `report.financial.read`, `report.inventory.read`, `report.operational.read`
- **role**: `role.read`
- **session**: `session.read`

### Patient (`patient`)

Patient portal / mobile app user. Access is limited to the patient’s own records.

Default scope: **organization** · 9 permissions

- **notification**: `notification.read`
- **self**: `self.appointment.cancel`, `self.appointment.create`, `self.appointment.read`, `self.billing.read`, `self.diagnostic.read`, `self.profile.read`, `self.profile.update`, `self.record.read`
