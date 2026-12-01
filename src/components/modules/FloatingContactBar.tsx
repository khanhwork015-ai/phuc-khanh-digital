import { Flag, Mail, MessageCircle, MessagesSquare, Phone } from "lucide-react";
import { contactConfig } from "@/data/site-config";

const contactLinks = [
  { label: "Gọi", description: `Gọi ${contactConfig.phoneDisplay}`, href: contactConfig.phoneHref, icon: Phone, external: false },
  { label: "Zalo", description: "Nhắn Zalo Phúc Khánh Digital", href: contactConfig.zaloUrl, icon: MessageCircle, external: true },
  { label: "Messenger", description: "Nhắn Messenger Phúc Khánh Digital", href: contactConfig.messengerUrl, icon: MessagesSquare, external: true },
  { label: "Fanpage", description: "Xem Fanpage Phúc Khánh Digital", href: contactConfig.fanpageUrl, icon: Flag, external: true },
  { label: "Email", description: `Gửi email đến ${contactConfig.email}`, href: `mailto:${contactConfig.email}`, icon: Mail, external: false },
] as const;

export function FloatingContactBar() {
  return (
    <nav
      aria-label="Liên hệ nhanh"
      className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom))] left-[max(0.75rem,env(safe-area-inset-left))] right-[max(0.75rem,env(safe-area-inset-right))] z-40 mx-auto max-w-sm rounded-2xl border border-line-strong bg-surface p-1.5 sm:bottom-[max(1.5rem,env(safe-area-inset-bottom))] sm:left-auto sm:right-[max(1.5rem,env(safe-area-inset-right))] sm:w-[360px]"
    >
      <ul className="grid grid-cols-5">
        {contactLinks.map(({ label, description, href, icon: Icon, external }) => (
          <li key={label}>
            <a
              href={href}
              aria-label={description}
              title={description}
              target={external ? "_blank" : undefined}
              rel={external ? "noopener noreferrer" : undefined}
              className="flex min-h-14 touch-manipulation flex-col items-center justify-center gap-1 rounded-xl px-0.5 py-2 text-[10px] font-semibold text-fg-2 transition-colors hover:bg-accent-muted hover:text-accent focus-visible:bg-accent-muted focus-visible:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent min-[360px]:text-[11px]"
            >
              <Icon size={20} strokeWidth={1.75} className="text-accent" aria-hidden />
              {label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
