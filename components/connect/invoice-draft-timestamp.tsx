import type { LangId } from "@/lib/connect/data";

export function InvoiceDraftTimestamp({ value, language, kind }: {
  value: string;
  language: LangId;
  kind: "created" | "updated";
}) {
  const labels = language === "ar" ? { created: "أُنشئت", updated: "آخر تعديل" }
    : language === "fr" ? { created: "Créé le", updated: "Dernière modification" }
      : { created: "Created", updated: "Last updated" };

  return (
    <span>
      {labels[kind]}{" "}
      <time dateTime={value}>
        {new Intl.DateTimeFormat(language, {
          year: "numeric", month: "short", day: "numeric",
          hour: "2-digit", minute: "2-digit", timeZoneName: "short",
        }).format(new Date(value))}
      </time>
    </span>
  );
}
