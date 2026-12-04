export const featuredProducts = [
  {
    id: 'funpay-cardinal-hosting',
    title: 'Хостинг для FunPay Cardinal',
    price: '75 ₽',
    description: 'Хостинг для продавцов FunPay. Cardinal остаётся онлайн, когда ваш компьютер выключен. На нём работают подключённые плагины, обработчики заказов, шаблоны ответов и уведомления Telegram.',
    gallery: [['hosting-preview', 'Иллюстрация хостинга']]
  },
  {
    id: 'autosmm-4',
    title: 'AutoSMM · 1.0',
    price: '100 ₽',
    description: 'Автоматизирует SMM-заказы FunPay. Подключает API провайдера, принимает ссылку от покупателя, отправляет заказ и сообщает его статус. В меню /smm можно приостановить продажи, управлять лотами, смотреть статистику и менять шаблоны сообщений.',
    gallery: [
      ['autosmm-cover', 'Обложка AutoSMM'],
      ['autosmm-preview', 'Иллюстрация автоматизации заказов']
    ]
  },
  {
    id: 'autosteam-rent',
    title: 'AutoRentSteam · 1.0',
    price: '100 ₽',
    description: 'Управляет арендой Steam-аккаунтов на FunPay. Привязывает лоты по ID или ссылке, учитывает часы работы и наличие аккаунтов. В /rent видны сроки аренды и задержки проверки. Можно включить ручное подтверждение первой аренды. После аренды аккаунт возвращается в выдачу после подтверждённой смены пароля.',
    gallery: [
      ['autorentsteam-cover', 'Обложка AutoRentSteam'],
      ['autorentsteam-preview', 'Иллюстрация аренды Steam']
    ]
  }
];

export const productGallery = new Map(featuredProducts.map(item => [item.id, item.gallery]));
export const productArt = featuredProducts.flatMap(item => item.gallery.map(([key]) => key));
