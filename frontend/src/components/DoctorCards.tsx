import { Calendar } from 'lucide-react';
import type { Doctor } from '../hooks/useClinicCall';

export function DoctorCards({ doctors }: { doctors: Doctor[] }) {
  return (
    <section>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-500">
          Practitioners &amp; Available Slots
        </h2>
        <span className="text-xs text-slate-400">
          Updates automatically upon voice confirmation
        </span>
      </div>

      <div className="grid gap-5 md:grid-cols-3">
        {doctors.map((doctor) => (
          <div
            key={doctor.id}
            className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs"
          >
            <div>
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-base font-semibold text-slate-900">{doctor.name}</h3>
                  <p className="text-xs font-medium text-slate-500">{doctor.specialty}</p>
                </div>
                <span className="rounded-md bg-slate-100 px-2 py-1 font-mono text-[11px] font-medium text-slate-600">
                  ID #{doctor.id}
                </span>
              </div>

              <div className="mt-5 space-y-2">
                {doctor.slots.map((slot) => {
                  const booked = Boolean(slot.is_booked);
                  return (
                    <div
                      key={slot.id}
                      className={`flex items-center justify-between rounded-lg border px-3 py-2 text-xs transition ${
                        booked
                          ? 'border-slate-100 bg-slate-50 text-slate-400'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-mono">
                        <Calendar className="h-3.5 w-3.5 text-slate-400" />
                        <span>{slot.date}</span>
                        <span className="text-slate-300">•</span>
                        <span className="font-medium">{slot.time}</span>
                      </div>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                          booked
                            ? 'bg-slate-200/70 text-slate-500'
                            : 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80'
                        }`}
                      >
                        {booked ? 'Booked' : 'Open'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
