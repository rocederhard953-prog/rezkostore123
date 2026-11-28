export const featuredProducts = [
  {
    id: 'funpay-cardinal-hosting',
    title: 'Хостинг для FunPay Cardinal',
    price: '75 ₽',
    description: 'Мой хостинг для FunPay Cardinal. Cardinal помогает обрабатывать заказы и сообщения на FunPay: отвечает покупателям по шаблонам, уведомляет о событиях и запускает подключённые плагины. Хостинг позволяет держать Cardinal онлайн, даже когда ваш компьютер выключен.',
    gallery: [
      ['hosting-chat', 'Автоматический ответ покупателю'],
      ['hosting-order', 'События по заказу и сообщение после завершения']
    ]
  },
  {
    id: 'autosmm-4',
    title: 'AutoSmm 4.0',
    price: '100 ₽',
    description: 'Плагин для заказов SMM на FunPay. В меню собраны управление лотами и сервисами, настройки API, статистика и логи. Настройки разложены по разделам, а покупатель получает подтверждение и может посмотреть статус заказа.',
    gallery: [
      ['smm-menu', 'Меню плагина и настройки'],
      ['smm-order', 'Подтверждение и статус заказа']
    ]
  },
  {
    id: 'autosteam-rent',
    title: 'AutoSteam Rent',
    price: '100 ₽',
    description: 'Плагин для управления арендой Steam-аккаунтов на FunPay. В меню видны активные аренды и свободные аккаунты, а лоты можно привязывать к типам игр. Плагин помогает проверить заказ перед выдачей и отслеживать срок аренды.',
    gallery: [
      ['steam-menu', 'Управление аккаунтами, лотами и арендами'],
      ['steam-review', 'Проверка заказа перед выдачей'],
      ['steam-delivery', 'Подтверждение выдачи со скрытыми данными']
    ]
  }
];

export const productGallery = new Map(featuredProducts.map(item => [item.id, item.gallery]));
export const productArt = featuredProducts.flatMap(item => item.gallery.map(([key]) => key));
