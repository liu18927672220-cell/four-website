// Brand information, navigation, editable settings and the option lists used by the request form.
// Contact details, social links and notifications are edited from the admin panel → الإعدادات.
// Services, packages, offers and FAQ live in the database (admin panel → المحتوى).

export const brand = {
  name: 'Four',
  legalName: 'Four — Four Tech & Four Studio',
  tagline: 'نبني حضورك الرقمي من الفكرة… للإطلاق',
  description:
    'Four شركة عراقية تجمع البرمجة والمحتوى تحت سقف واحد: Four Tech تبني المواقع والمتاجر والتطبيقات والأنظمة، و Four Studio تصوّر وتمنتج وتدير حساباتك وحملاتك الإعلانية.',
  city: 'بغداد',
  country: 'العراق',
  countryCode: 'IQ',
  founded: '2026',
};

export const nav = [
  { href: '/', label: 'الرئيسية' },
  { href: '/tech', label: 'Four Tech' },
  { href: '/studio', label: 'Four Studio' },
  { href: '/packages', label: 'الباقات' },
  { href: '/work', label: 'أعمالنا' },
  { href: '/blog', label: 'المدونة', needsPosts: true },
  { href: '/about', label: 'من نحن' },
  { href: '/faq', label: 'الأسئلة' },
];

/** Defaults for the editable settings (Admin → Settings). Empty values are hidden on the site. */
export const settingsSchema = [
  { group: 'التواصل', key: 'whatsapp', label: 'رقم الواتساب', type: 'phone', default: '', hint: 'مثال: 07701234567 — يظهر زر واتساب بكل الموقع' },
  { group: 'التواصل', key: 'phone', label: 'رقم الاتصال', type: 'phone', default: '', hint: 'إذا تركته فارغ ينعرض رقم الواتساب' },
  { group: 'التواصل', key: 'email', label: 'البريد الإلكتروني', type: 'email', default: '', hint: 'مثال: info@four.iq' },
  { group: 'التواصل', key: 'address', label: 'العنوان', type: 'text', default: 'بغداد، العراق' },
  { group: 'التواصل', key: 'maps_url', label: 'رابط الموقع على خرائط Google', type: 'url', default: '' },
  { group: 'التواصل', key: 'hours', label: 'أوقات العمل', type: 'text', default: '', hint: 'مثال: السبت – الخميس، 10 صباحاً – 8 مساءً' },
  { group: 'السوشيال ميديا', key: 'instagram_tech', label: 'إنستغرام Four Tech', type: 'url', default: '', hint: 'الرابط الكامل، مثال: https://www.instagram.com/fourtech.iq/' },
  { group: 'السوشيال ميديا', key: 'instagram_studio', label: 'إنستغرام Four Studio', type: 'url', default: '' },
  { group: 'السوشيال ميديا', key: 'tiktok', label: 'تيك توك', type: 'url', default: '' },
  { group: 'السوشيال ميديا', key: 'facebook', label: 'فيسبوك', type: 'url', default: '' },
  { group: 'السوشيال ميديا', key: 'youtube', label: 'يوتيوب', type: 'url', default: '' },
  { group: 'السوشيال ميديا', key: 'linkedin', label: 'لينكدإن', type: 'url', default: '' },
  { group: 'الإعلان أعلى الموقع', key: 'announcement', label: 'نص الشريط العلوي', type: 'text', default: 'عرض الافتتاح: خصم 20% على باقة الانطلاق لأول 10 عملاء', hint: 'يظهر أعلى كل الصفحات — اتركه فارغ لإخفائه' },
  { group: 'الإعلان أعلى الموقع', key: 'announcement_link', label: 'رابط الشريط', type: 'path', default: '/packages#offers', hint: 'رابط داخلي يبدأ بـ / مثل /packages#offers' },
  { group: 'أرقام الإنجازات', key: 'stat1_value', label: 'الرقم 1', type: 'short', default: '', hint: 'مثال: +25 — تظهر الأرقام بالرئيسية فقط إذا عبّيتها' },
  { group: 'أرقام الإنجازات', key: 'stat1_label', label: 'وصف الرقم 1', type: 'text', default: 'مشروع منجز' },
  { group: 'أرقام الإنجازات', key: 'stat2_value', label: 'الرقم 2', type: 'short', default: '' },
  { group: 'أرقام الإنجازات', key: 'stat2_label', label: 'وصف الرقم 2', type: 'text', default: 'عميل' },
  { group: 'أرقام الإنجازات', key: 'stat3_value', label: 'الرقم 3', type: 'short', default: '' },
  { group: 'أرقام الإنجازات', key: 'stat3_label', label: 'وصف الرقم 3', type: 'text', default: 'فيديو ومحتوى' },
  { group: 'أرقام الإنجازات', key: 'stat4_value', label: 'الرقم 4', type: 'short', default: '' },
  { group: 'أرقام الإنجازات', key: 'stat4_label', label: 'وصف الرقم 4', type: 'text', default: 'حملة إعلانية' },
  { group: 'الإشعارات', key: 'telegram_token', label: 'توكن بوت تيليگرام', type: 'secret', default: '', hint: 'سوّي بوت من @BotFather بتيليگرام وانسخ التوكن هنا.' },
  { group: 'الإشعارات', key: 'telegram_chat_id', label: 'رقم المحادثة (Chat ID)', type: 'chatid', default: '', hint: 'اتركه فارغ: أرسل /start للبوت واضغط «ربط تيليگرام» وينملأ تلقائياً.' },
  { group: 'الإشعارات', key: 'notify_email', label: 'الإيميل اللي توصله الطلبات', type: 'email', default: '' },
  { group: 'الإشعارات', key: 'smtp_host', label: 'سيرفر الإيميل (SMTP)', type: 'host', default: '', hint: 'لـ Gmail: smtp.gmail.com' },
  { group: 'الإشعارات', key: 'smtp_port', label: 'المنفذ', type: 'port', default: '465', hint: '465 أو 587' },
  { group: 'الإشعارات', key: 'smtp_user', label: 'إيميل الإرسال', type: 'email', default: '' },
  { group: 'الإشعارات', key: 'smtp_pass', label: 'كلمة مرور الإرسال', type: 'secret', default: '', hint: 'لـ Gmail استخدم «كلمة مرور التطبيقات» (App Password)، مو كلمة مرور حسابك.' },
  { group: 'القياس والإعلانات', key: 'ga_id', label: 'Google Analytics (Measurement ID)', type: 'gaid', default: '', hint: 'مثال: G-ABC123XYZ — اتركه فارغ إذا ما تستخدمه' },
  { group: 'القياس والإعلانات', key: 'meta_pixel_id', label: 'Meta Pixel ID', type: 'pixel', default: '', hint: 'رقم البكسل من Meta Events Manager — يسجّل كل طلب كـ Lead' },
];

/** The request form always offers this last choice. */
export const otherService = ['other', 'شي ثاني / مو متأكد'];

export const budgetOptions = [
  ['', 'غير محددة'],
  ['lt500', 'أقل من 500$'],
  ['500-1500', 'من 500$ إلى 1,500$'],
  ['1500-5000', 'من 1,500$ إلى 5,000$'],
  ['gt5000', 'أكثر من 5,000$'],
];

export const timelineOptions = [
  ['', 'مرن'],
  ['urgent', 'مستعجل (خلال أسبوعين)'],
  ['month', 'خلال شهر'],
  ['quarter', 'خلال 3 أشهر'],
];

export const contactMethods = [
  ['whatsapp', 'واتساب'],
  ['call', 'اتصال هاتفي'],
  ['email', 'البريد الإلكتروني'],
];

export const leadStatuses = [
  ['new', 'جديد'],
  ['contacted', 'تم التواصل'],
  ['negotiating', 'قيد التفاوض'],
  ['won', 'تم الاتفاق'],
  ['lost', 'لم يتم'],
  ['spam', 'سبام'],
];

export const labelOf = (list, key) => (list.find(([k]) => k === key) || [, ''])[1];

/** FAQ groups, in page order. */
export const faqGroupList = [
  ['general', 'عام'],
  ['tech', 'Four Tech'],
  ['studio', 'Four Studio'],
  ['packages', 'الدفع والاتفاق'],
];

/** Colour styles for packages. */
export const packageAccents = [
  ['teal', 'تركوازي (Four Tech)'],
  ['coral', 'برتقالي (Four Studio)'],
  ['both', 'الاثنين'],
];
