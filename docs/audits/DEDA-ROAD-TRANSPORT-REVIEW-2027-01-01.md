# مرشح النقل الداخلي بعد 100476

الفرع deda-100451-owner-admin-session-safe-repair-2026-11-20 ومراجع 40eb9a0 و9300c140 وe94cde5. طلب سالم مرشح مراجعة فقط قبل الموافقة، دون نشر أو مفاتيح أو APK أو تغيير مشروع أو أدوار أو بيانات أو توقيع أو إدارة. الحالة جزئية.

## مراجعة حزمة العامل

أعادت .github/workflows/deda-road-emulators-only.yml عند f0c4d254da68f2767ad9103bdb502c013160f61a تركيب العامل المثبت من 5dbf2e96 مع الرقع السابقة حتى 100474 التي يستعملها 100476. [الفحص 53074203599](https://github.com/mosubiyi-prog/d-iraq-ludo/actions/runs/53074203599/job/164348549242) طابق أسماء وأحجام وبصمات الملفات الـ36 مع البيان السابق. ثم استدعى prepare-deployment.cjs محلياً دون نشر. بقي 35 ملفاً مطابقاً بايتاً ببايت. تغيّر vercel-worker.cjs وأضيف runtime/qa/stage03/road.cjs فقط. لا تغيير لحزم الاعتماد أو server.ts أو مسارات الإدارة أو محفظة الزينة. نجح اختبار العامل الأصلي في الحزمتين، ومرّ طلب خارج مسار الطريق للمعالج الأصلي. هذه مقارنة بمصدر النشر الموثق وليست قراءة جديدة لملفات Vercel الحية أو إثباتاً لكل عملية ممكنة.

الوصفة تطبق تعديلاً للمراجعة على qa/stage03/vercel-rewards/vercel-worker.cjs وprepare-deployment.cjs وتنسخ road.cjs من qa/road-worker-integration.json الخاص عند 090bea7b334f3c8fff73368ae11fa4d96ce47e40. لا تُرفع الحزمة. يرفض المرشح التشغيل خارج المحاكي. لا ينبغي تفعيل العلم في الهاتف قبل اعتماد نقل العامل فعلاً وإتاحة مسار الخدمة وخطة الإشراف وإثبات صلاحية الحساب.

## تحديد هوية التشغيل وقراءة الأذونات

الاسم الموثق في GitHub Actions هو deda-qa-reward-worker@deda-qa-uid-lab-20261108.iam.gserviceaccount.com. لا يثبت أنه الفاعل الذي استعمله نشر Vercel. لا تستعمل حساب قارئ القواعد بدلاً منه.

1. في Google Cloud Console اختر deda-qa-uid-lab-20261108 ثم Logging ثم Logs Explorer. افحص سجلاً قائماً من فترة تشغيل معروفة للعامل دون إرسال طلب جديد. استخدم protoPayload.serviceName="firestore.googleapis.com" مع تحديد الوقت. راجع محلياً protoPayload.authenticationInfo.principalEmail وسلسلة serviceAccountDelegationInfo إن توفرت. طابق المصدر مع هوية Vercel عبر سجل iamcredentials.googleapis.com لعملية GenerateAccessToken وprincipalSubject ومورد الحساب. لا تعتمد على الوقت وحده أو سجل GitHub. إن غابت سجلات Data Access لا تفعّلها ضمن هذه الموافقة ولا تفترض هوية.
2. من IAM & Admin ثم Policy Troubleshooter اختر الفاعل المثبت والمورد //firestore.googleapis.com/projects/deda-qa-uid-lab-20261108/databases/(default) وافحص datastore.databases.get وdatastore.entities.get وdatastore.entities.list وdatastore.entities.create وdatastore.entities.update كل إذن منفرداً. تحقق من firebaseauth.users.get على المشروع لفحص إلغاء الرمز. يكفي إبلاغ النتيجة مسموح أو مرفوض أو غير محسوم ووجود شرط زمني، دون نسخ أي رمز أو سجل أو مفتاح. لا تعديل IAM. إذا لم يكن هناك قارئ مخوّل لا تفترض أن المنع يخص العامل نفسه.

## نقل التطبيق وفتح الأقسام

qa/deda-road-transport-overlay.py عند d9697bdd7e191cb48aad54e8c8f9e9d95775b5ad الخاص يعيد تطبيق تصحيحات الدفعة السابقة على المصدر المجمّع، ومن ضمنها lib/deda_stage03_lab_uid_storage_2026_11_25.dart وlib/main.dart وlib/deda_weekly_leaderboard_page.dart. الوصفة .github/workflows/deda-road-transport-check.yml عند 56530b912122ad7f417db18ab2ba927f7fc150ad تشغل الفحص دون APK. نُقل تشغيل مسبار HTTP إلى ما بعد تركيب التصحيح. [المهمة 164348441495](https://github.com/mosubiyi-prog/d-iraq-ludo/actions/runs/53074172201/job/164348441495) نجحت في تحليل المصدر مع 642 ملاحظة غير مانعة، ومسبار النقل، و18 اختباراً معزولاً.

الربط في سجل الخريطة مغلق افتراضياً بواسطة DEDA_QA_APPROVED_ROAD_WORKER_V1. يشترط الإصدار المختبري وقناة HTTPS من _replacementOrigin ومسار /deda-qa/road/v1/command وهوية Google نفسها ومشروع وتطبيق المختبر وApp Check وحراس الجلسة واستبعاد الحساب الثابت. أُخذت دالة HTTP نفسها للفحص على loopback داخل مساحة شبكة معزولة. نجحت إعادة المحاولة بجسم مطابق ومفتاح واحد بعد 503 ورفض التحويل وعدم تكرار 401 و403 وإيقاف الإرسال عند تغير الجلسة. هذا لا يثبت إصدار رمز جهاز سالم. لا إعادة تلقائية للشراء أو أي تغيير في رصيد التطبيق.

راجعت مسارات القراءات السابقة. يستعمل عداد الأصدقاء قراءة الملف الموثقة سلفاً، ولا يعاد طلب الحساب من أجل الدوري مرتين. أضيف حارس لمنع تداخل طلب صورة الزينة لنفس كائن الجلسة وهي قراءة اختيارية غير مانعة. تُزال علامة الانتظار عند انتهاء العملية دون حفظ صلاحية دائمة. لم ألغ التحقق الإلزامي للافتتاح أو بعد الشراء. استمر نجاح اختبار الدوري 15 دقة بالاتجاهين واختبارات الدخول للبطاقات والإدارة والرجوع. لا جلسة هاتف حالية لاختبار زمن بدء التشغيل أو جميع الأقسام أو التيقن من نتائج الأسبوعين وسجل المظهر. لا يُستدل من زمن الاختبار على أداء الجهاز.
