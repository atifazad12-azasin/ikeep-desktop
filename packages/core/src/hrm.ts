import { saveRecord, deleteRecord } from "./sync";

// HRM offline: employees (LWW), attendance (per employee+day), leave requests (create only).
// Payroll, leave approval and balances are computed by the server - online only.

export interface EmployeeInput {
  name: string; fatherName?: string; cnic?: string; gender?: string; phone?: string; email?: string; address?: string;
  departmentId?: string; designationId?: string; shiftId?: string; employmentType?: string; joiningDate?: string;
}
export const saveEmployee = (data: EmployeeInput, id?: string) => saveRecord("employees", data as any, id);
export const removeEmployee = (id: string) => deleteRecord("employees", id);

export interface AttendanceInput {
  employeeId: string; date: string; // YYYY-MM-DD
  status: "present" | "absent" | "half_day" | "leave" | "unmarked";
  checkIn?: string; checkOut?: string; note?: string; // HH:mm
}
export const markAttendance = (a: AttendanceInput) => saveRecord("hr_attendance", { ...a } as any, `${a.employeeId}:${a.date}`);

export interface LeaveInput { employeeId: string; leaveTypeId: string; fromDate: string; toDate: string; halfDay?: boolean; reason?: string }
export const requestLeave = (l: LeaveInput) => saveRecord("hr_leave_requests", { ...l, status: "pending" } as any);
