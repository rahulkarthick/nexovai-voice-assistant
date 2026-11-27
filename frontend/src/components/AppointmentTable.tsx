import { UserCheck } from 'lucide-react';
import type { Appointment } from '../hooks/useClinicCall';

interface AppointmentTableProps {
  appointments: Appointment[];
  highlightedId: number | null;
}

export function AppointmentTable({ appointments, highlightedId }: AppointmentTableProps) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
      <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
        <div className="flex items-center gap-2">
          <UserCheck className="h-4 w-4 text-slate-500" />
          <h2 className="text-sm font-semibold text-slate-900">Confirmed Appointments</h2>
        </div>
        <span className="font-mono text-xs text-slate-400">SQLite WAL • Real-Time Sync</span>
      </div>

      {appointments.length === 0 ? (
        <div className="px-6 py-12 text-center">
          <p className="text-sm font-medium text-slate-600">No active appointments booked yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Click &ldquo;Try Voice Call&rdquo; to book or cancel an appointment by phone number.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="px-6 py-3">Ref</th>
                <th className="px-6 py-3">Caller Phone</th>
                <th className="px-6 py-3">Doctor</th>
                <th className="px-6 py-3">Date &amp; Time</th>
                <th className="px-6 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {appointments.map((appt) => (
                <tr key={appt.id} className={highlightedId === appt.id ? 'animate-row-flash' : ''}>
                  <td className="px-6 py-3.5 font-mono text-xs text-slate-500">#{appt.id}</td>
                  <td className="px-6 py-3.5 font-mono text-xs font-semibold text-slate-900">
                    {appt.patient_phone}
                  </td>
                  <td className="px-6 py-3.5">
                    <div className="font-medium text-slate-900">{appt.doctor_name}</div>
                    <div className="text-xs text-slate-500">{appt.specialty}</div>
                  </td>
                  <td className="px-6 py-3.5 font-mono text-xs text-slate-700">
                    {appt.date} at {appt.time}
                  </td>
                  <td className="px-6 py-3.5">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                      {appt.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
