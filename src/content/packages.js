// Starting content for packages and launch offers. On first run it is copied into the database
// (migration 3); after that, packages and offers are edited from the admin panel.

export const packages = [
  {
    key: 'package-start',
    // Older versions kept the prices in the settings table under these keys.
    priceKey: 'price_start',
    offerKey: 'price_start_offer',
    price: '600$',
    offer: '480$',
    name: 'باقة الانطلاق',
    period: 'دفعة واحدة',
    audience: 'لمن يبدأ مشروعه أونلاين',
    accent: 'teal',
    includes: [
      'موقع تعريفي حتى 5 صفحات مع لوحة تحكم بالعربي',
      'تصميم شعار بسيط، أو تحسين شعارك الحالي',
      'جلسة تصوير للمنتجات أو المكان (حتى 15 صورة معدّلة)',
      'تجهيز حسابات إنستغرام وفيسبوك: البايو والهايلايت وأول 6 تصاميم',
      'ربط واتساب وخرائط Google وإنشاء ملف Google Business',
      'دومين ‎.com واستضافة لمدة سنة',
      'دعم فني مجاني لمدة شهر بعد الإطلاق',
    ],
  },
  {
    key: 'package-growth',
    // Older versions kept the prices in the settings table under these keys.
    priceKey: 'price_growth',
    offerKey: 'price_growth_offer',
    price: '390$',
    offer: '',
    name: 'باقة النمو',
    period: 'شهرياً',
    audience: 'لمن يريد زبائن أكثر كل شهر',
    accent: 'both',
    recommended: true,
    includes: [
      'إدارة حسابين (إنستغرام + فيسبوك أو تيك توك)',
      'خطة محتوى شهرية وكتابة الكابشن والهاشتاگات',
      '12 تصميم بوست + 8 ستوري شهرياً',
      '4 فيديوهات ريلز شهرياً (فكرة وتصوير ومونتاج)',
      'إدارة حملة إعلانية ممولة',
      'تقرير أداء شهري',
    ],
  },
  {
    key: 'package-pro',
    // Older versions kept the prices in the settings table under these keys.
    priceKey: 'price_pro',
    offerKey: 'price_pro_offer',
    price: '790$',
    offer: '',
    name: 'باقة الاحتراف',
    period: 'شهرياً',
    audience: 'للشركات التي تريد حضوراً قوياً',
    accent: 'coral',
    includes: [
      'إدارة 3 حسابات مع الرد على الرسائل والتعليقات',
      '20 تصميم بوست + 12 ستوري شهرياً',
      '8 فيديوهات ريلز شهرياً (فكرة وتصوير ومونتاج)',
      'فيديو إعلاني احترافي كل 3 أشهر',
      'إدارة حملات ممولة متعددة',
      'استضافة وصيانة موقعك مشمولة',
      'اجتماع شهري لمراجعة النتائج والخطة',
    ],
  },
];

/** Launch offers (عروض الافتتاح). */
export const offers = [
  {
    icon: 'bolt',
    title: 'خصم الافتتاح على باقة الانطلاق',
    text: 'لأول 10 عملاء: باقة الانطلاق كاملة بـ {offer} بدل {price}.',
    // {price} and {offer} are filled from this package. An offer that uses {offer} hides itself
    // when the package has no offer price.
    package: 'package-start',
    service: 'package-start',
    cta: 'احجز مكانك',
  },
  {
    icon: 'globe',
    title: 'صفحة هبوط مجاناً',
    text: 'اشترك بباقة النمو لمدة 3 أشهر، ونصمّم لمشروعك صفحة هبوط (Landing Page) مجاناً.',
    service: 'package-growth',
    cta: 'اطلب العرض',
  },
  {
    icon: 'search',
    title: 'فحص مجاني لحسابك وموقعك',
    text: 'نراجع حسابك على إنستغرام وموقعك، ونرسلك تقريراً بالملاحظات وخطة تحسين. مجاناً وبدون أي التزام.',
    service: 'other',
    cta: 'اطلب الفحص المجاني',
  },
  {
    icon: 'users',
    title: 'رشّح صاحب مشروع',
    text: 'إذا رشّحت لنا صاحب مشروع واشترك معنا، تحصل على خصم 10% من فاتورتك القادمة.',
    service: 'other',
    cta: 'تواصل معنا',
  },
];

export const packageNotes = [
  'الأسعار بالدولار الأمريكي، ويمكن الدفع بالدينار العراقي حسب سعر الصرف يوم الدفع.',
  'الباقات الشهرية تتجدد كل شهر، وننصح بثلاثة أشهر على الأقل حتى تظهر النتائج بوضوح.',
  'الأسعار لا تشمل ميزانية الإعلانات الممولة التي تُدفع للمنصّات مباشرة.',
  'يمكن تعديل أي باقة لتناسب احتياجك وميزانيتك.',
];
