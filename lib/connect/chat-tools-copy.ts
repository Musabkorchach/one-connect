const en = {
  media: "Media", links: "Links", files: "Files", empty: "Nothing shared here yet.",
  shareContact: "Share a contact", shareEmail: "Share an email address",
  email: "Email address", choose: "Choose a contact", send: "Send",
  forward: "Forward", recipient: "Send to", failed: "Could not send. Try again.",
  forwarded: "Message forwarded", appointment: "Propose an appointment",
  dateTime: "Date and time", future: "Choose a future date and time.",
  sendProposal: "Send proposal", sending: "Sending…", proposal: "Appointment proposal",
  appointmentResponse: "Appointment response",
  accepted: "Confirmed", declined: "Declined", alternative: "Alternative proposed",
  accept: "Accept", decline: "Unavailable", counter: "Propose another time",
  awaiting: "Awaiting a response", expired: "Time has passed", responseSent: "Response sent",
};

const ar: typeof en = {
  media: "الوسائط", links: "الروابط", files: "الملفات", empty: "لا توجد عناصر مشتركة هنا بعد.",
  shareContact: "مشاركة جهة اتصال", shareEmail: "مشاركة عنوان بريد إلكتروني",
  email: "عنوان البريد الإلكتروني", choose: "اختر جهة اتصال", send: "إرسال",
  forward: "إعادة توجيه", recipient: "إرسال إلى", failed: "تعذّر الإرسال. حاول مجددًا.",
  forwarded: "تمت إعادة توجيه الرسالة", appointment: "اقتراح موعد",
  dateTime: "التاريخ والوقت", future: "اختر تاريخًا ووقتًا في المستقبل.",
  sendProposal: "إرسال الاقتراح", sending: "جارٍ الإرسال…", proposal: "اقتراح موعد",
  appointmentResponse: "رد على اقتراح الموعد",
  accepted: "تم تأكيد الموعد", declined: "تم الاعتذار", alternative: "تم اقتراح وقت بديل",
  accept: "قبول", decline: "غير متاح", counter: "اقتراح وقت آخر",
  awaiting: "بانتظار الرد", expired: "انقضى وقت الموعد", responseSent: "تم إرسال الرد",
};

const fr: typeof en = {
  media: "Médias", links: "Liens", files: "Fichiers", empty: "Aucun élément partagé pour le moment.",
  shareContact: "Partager un contact", shareEmail: "Partager une adresse e-mail",
  email: "Adresse e-mail", choose: "Choisir un contact", send: "Envoyer",
  forward: "Transférer", recipient: "Envoyer à", failed: "Envoi impossible. Réessayez.",
  forwarded: "Message transféré", appointment: "Proposer un rendez-vous",
  dateTime: "Date et heure", future: "Choisissez une date et une heure futures.",
  sendProposal: "Envoyer la proposition", sending: "Envoi en cours…", proposal: "Proposition de rendez-vous",
  appointmentResponse: "Réponse au rendez-vous",
  accepted: "Confirmé", declined: "Refusé", alternative: "Autre horaire proposé",
  accept: "Accepter", decline: "Indisponible", counter: "Proposer un autre horaire",
  awaiting: "En attente de réponse", expired: "Horaire passé", responseSent: "Réponse envoyée",
};

export function getChatToolsCopy(locale: string) {
  return locale === "ar" ? ar : locale === "fr" ? fr : en;
}
