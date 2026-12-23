import type { Certificate } from "@workspace/api-client-react";
import { fmtDate } from "@/lib/fmt";

export function CertificateView({ cert }: { cert: Certificate }) {
  return (
    <div
      className="print-cert relative mx-auto aspect-[1.414/1] w-full max-w-5xl overflow-hidden bg-[hsl(42_60%_96%)] p-[3.2%] text-[hsl(190_52%_11%)] shadow-[8px_8px_0_hsl(var(--foreground))]"
      style={{ containerType: "inline-size" }}
      data-testid="certificate"
    >
      <div className="absolute inset-[1.6%] border-[0.5cqw] border-[hsl(189_68%_19%)]" />
      <div className="absolute inset-[2.8%] border-[0.15cqw] border-[hsl(43_80%_45%)]" />
      {["left-[1.6%] top-[1.6%]", "right-[1.6%] top-[1.6%]", "left-[1.6%] bottom-[1.6%]", "right-[1.6%] bottom-[1.6%]"].map((p) => (
        <div key={p} className={`absolute ${p} h-[6cqw] w-[6cqw] bg-[hsl(189_68%_19%)]`} style={{ clipPath: "polygon(0 0,100% 0,100% 20%,20% 20%,20% 100%,0 100%)", transform: p.includes("right") && p.includes("bottom") ? "rotate(180deg)" : p.includes("right") ? "rotate(90deg)" : p.includes("bottom") ? "rotate(-90deg)" : undefined }} />
      ))}
      <div className="relative flex h-full flex-col items-center justify-between px-[6%] py-[4%] text-center">
        <div>
          <div className="font-mono text-[1.3cqw] font-bold uppercase tracking-[0.4em] text-[hsl(189_68%_19%)]">Field Operations · Training Division</div>
          <div className="mt-[1.6cqw] font-serif text-[5.2cqw] font-extrabold leading-none tracking-tight">Certificate of Completion</div>
          <div className="mx-auto mt-[1.2cqw] h-[0.3cqw] w-[18cqw] bg-[hsl(43_90%_50%)]" />
        </div>
        <div>
          <div className="font-serif text-[1.7cqw] italic text-[hsl(190_16%_32%)]">This is to certify that</div>
          <div className="mt-[0.8cqw] font-serif text-[5cqw] font-semibold leading-tight" data-testid="text-cert-name">{cert.userName}</div>
          <div className="font-mono text-[1.3cqw] font-bold uppercase tracking-[0.3em] text-[hsl(189_68%_19%)]">{cert.city}</div>
          <div className="mx-auto mt-[1.6cqw] max-w-[70cqw] font-serif text-[1.9cqw] leading-snug">
            has successfully completed the <b>Five-Day On-the-Job Training for Field Officers</b>, covering wearable camera rig installation, worker onboarding and field-site protocol.
          </div>
        </div>
        <div className="grid w-full grid-cols-4 items-end gap-[2cqw]">
          {[
            ["OJT completed", fmtDate(cert.ojtCompletedAt)],
            ["Final quiz score", `${Math.round(cert.quizScore)}%`],
            ["Date of issue", fmtDate(cert.issuedAt)],
            ["Certificate no.", cert.certificateNumber],
          ].map(([k, v], i) => (
            <div key={k} className={i === 1 ? "relative" : ""}>
              <div className="border-b-[0.15cqw] border-[hsl(190_52%_11%)] pb-[0.5cqw] font-serif text-[1.9cqw] font-semibold" data-testid={`text-cert-${i}`}>{v}</div>
              <div className="mt-[0.5cqw] font-mono text-[1cqw] font-bold uppercase tracking-[0.2em] text-[hsl(190_16%_32%)]">{k}</div>
            </div>
          ))}
        </div>
      </div>
      <div className="absolute bottom-[14%] right-[7%] grid h-[11cqw] w-[11cqw] rotate-[-12deg] place-items-center rounded-full border-[0.4cqw] border-[hsl(8_72%_44%)] text-[hsl(8_72%_44%)] opacity-85">
        <div className="text-center font-mono font-bold uppercase leading-tight">
          <div className="text-[0.9cqw] tracking-[0.2em]">OJT</div>
          <div className="font-serif text-[2.2cqw]">Certified</div>
          <div className="text-[0.9cqw] tracking-[0.2em]">5 / 5 days</div>
        </div>
      </div>
    </div>
  );
}
