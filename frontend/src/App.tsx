import { useState } from "react";
import { Phone, Stethoscope } from "lucide-react";
import { useClinicCall } from "./hooks/useClinicCall";
import { DoctorCards } from "./components/DoctorCards";
import { AppointmentTable } from "./components/AppointmentTable";
import { PhoneDrawer } from "./components/PhoneDrawer";

export default function App() {
  const {
    doctors,
    appointments,
    highlightedId,
    callState,
    isMuted,
    elapsedSeconds,
    transcripts,
    audioLevels,
    startCall,
    endCall,
    toggleMute,
    resetCall,
    sendTextTurn,
    pttMode,
    isTalking,
    togglePttMode,
    startTalking,
    stopTalking,
  } = useClinicCall();

  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleOpenCall = () => {
    setDrawerOpen(true);
    if (callState === "idle" || callState === "ended") {
      startCall();
    }
  };

  const totalOpenSlots = (Array.isArray(doctors) ? doctors : []).reduce(
    (acc, doc) => acc + (Array.isArray(doc?.slots) ? doc.slots : []).filter((s) => !s.is_booked).length,
    0
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Stethoscope className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-semibold tracking-tight text-slate-900">
                  NexovAI Clinic Desk
                </h1>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  Live Sync
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Real-Time Voice Receptionist &amp; Schedule Operations
              </p>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="hidden items-center gap-6 border-r border-slate-200 pr-6 text-xs sm:flex">
              <div>
                <span className="text-slate-400">Open Slots</span>
                <p className="font-mono text-sm font-semibold text-slate-900">
                  {totalOpenSlots}
                </p>
              </div>
              <div>
                <span className="text-slate-400">Confirmed Bookings</span>
                <p className="font-mono text-sm font-semibold text-slate-900">
                  {appointments.length}
                </p>
              </div>
            </div>

            <button
              onClick={handleOpenCall}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition hover:bg-slate-800 active:scale-[0.99]"
            >
              <Phone className="h-4 w-4 text-emerald-400" />
              {callState === "connected" ? "Active Call" : "Try Voice Call"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-8 px-6 py-8">
        <DoctorCards doctors={doctors} />
        <AppointmentTable appointments={appointments} highlightedId={highlightedId} />
      </main>

      <PhoneDrawer
        open={drawerOpen}
        callState={callState}
        isMuted={isMuted}
        elapsedSeconds={elapsedSeconds}
        transcripts={transcripts}
        audioLevels={audioLevels}
        pttMode={pttMode}
        isTalking={isTalking}
        onTogglePttMode={togglePttMode}
        onStartTalking={startTalking}
        onStopTalking={stopTalking}
        onClose={() => {
          if (callState === "connected") endCall();
          setDrawerOpen(false);
        }}
        onEndCall={endCall}
        onToggleMute={toggleMute}
        onSendText={sendTextTurn}
        onRestartCall={() => {
          resetCall();
          startCall();
        }}
      />
    </div>
  );
}
