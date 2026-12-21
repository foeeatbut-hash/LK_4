// Демонстрационная переписка для разработки и тестов. На сервере кабинета
// (пустое хранилище) не используется: там темы создаются по ходу работы.
import type { ChatAttachment, ChatMessage, ChatThread } from '../types/hvac';

const ANNA = {
  sender: 'user' as const,
  authorId: 'u-designer-owner',
  authorName: 'Анна Котова',
  authorInitials: 'АК',
  authorRole: 'ГИП ОВиК · Югпроект',
};
const PAVEL = {
  sender: 'user' as const,
  authorId: 'u-designer-viewer',
  authorName: 'Павел Рябов',
  authorInitials: 'ПР',
  authorRole: 'Инженер ОВиК · Югпроект',
};
const SERGEY = {
  sender: 'veza' as const,
  authorId: 'u-veza-engineer',
  authorName: 'Демо Инженер',
  authorInitials: 'ДИ',
  authorRole: 'ОВиК · ВЕЗА',
};
const ELENA = {
  sender: 'veza' as const,
  authorId: 'u-veza-manager',
  authorName: 'Демо Менеджер',
  authorInitials: 'ДМ',
  authorRole: 'Менеджер проектов · ВЕЗА',
};

type Author = typeof ANNA | typeof SERGEY;

function at(day: number, hh: number, mm: number): string {
  // Ноябрь 2026, время московское (UTC+3).
  return new Date(Date.UTC(2026, 10, day, hh - 3, mm)).toISOString();
}

class Builder {
  readonly messages: ChatMessage[] = [];
  private seq = 0;
  private rev = 0;

  constructor(private readonly prefix: string) {}

  add(
    author: Author | typeof PAVEL | typeof ELENA,
    when: string,
    text: string,
    extra: Partial<ChatMessage> = {},
  ): ChatMessage {
    this.seq += 1;
    this.rev += 1;
    const m: ChatMessage = {
      id: `${this.prefix}-${this.seq}`,
      ...author,
      timestamp: when,
      text,
      seq: this.seq,
      rev: this.rev,
      ...extra,
    };
    this.messages.push(m);
    return m;
  }

  system(when: string, text: string): ChatMessage {
    return this.add({ ...SERGEY, authorName: 'ВЕЗА', authorInitials: 'В', authorRole: '' }, when, text, {
      kind: 'system',
    });
  }

  get lastRev(): number {
    return this.rev;
  }
}

const DWG: ChatAttachment = {
  type: 'file',
  refId: 'file-dwg-p1',
  label: 'Габаритный чертёж ВЕРОСА-300-075 П1.pdf',
  meta: '1,4 МБ',
  mime: 'application/pdf',
  size: 1_468_006,
  path: '07 Переписка/Габариты камеры и выемка фильтра/Габаритный чертёж ВЕРОСА-300-075 П1.pdf',
};

function nevsky(): ChatThread {
  const b = new Builder('m');
  b.add(
    ANNA,
    '2026-11-24T08:25:00.000Z',
    'Сергей, добрый день! Собрала черновик по БЦ «Невский Квартал» — пока известен только расход 6 500 м³/ч, аэродинамику сети доделаем к пятнице. Подскажите, пройдёт ли ВЕРОСА-300-075 по габаритам в камеру 4,2×2,8 м?',
    {
      attachment: {
        type: 'request',
        refId: 'req-0418',
        label: 'Черновик ЗВ-2026-0418 · П1, В1',
        meta: 'L = 6 500 м³/ч · Напор ΔP уточняется',
      },
    },
  );
  b.add(
    SERGEY,
    '2026-11-24T11:12:00.000Z',
    'Анна, здравствуйте! Да, при L = 6 500 м³/ч с роторным рекуператором ВЕРОСА-300-075 займёт 2 850 мм по длине + 900 мм зона обслуживания. Приложил габаритный чертёж для согласования с АР.',
    { attachment: DWG },
  );
  const a = b.messages[0];
  const s = b.messages[1];
  b.messages[1].attachments = [DWG];
  a.attachments = a.attachment ? [a.attachment] : undefined;
  return {
    id: 'thread-nevsky',
    projectId: 'proj-nevsky',
    requestId: 'req-0418',
    section: 'ОВиК',
    subject: 'ЗВ-2026-0418 · П1 · габариты камеры и выемка фильтра',
    vezaSpecialist: 'Демо Инженер',
    vezaRole: 'Ведущий инженер ОВиК · ВЕЗА',
    vezaPhoneExt: '+7 (495) 980-07-48, доб. 214',
    unreadCount: 1,
    updatedAt: s.timestamp,
    turn: 'designer',
    messages: b.messages,
    rev: b.lastRev,
    readMarkers: { 'u-designer-owner': 1 },
    vezaReadSeq: 2,
  };
}

function northGate(): ChatThread {
  const b = new Builder('ng');
  const m = b.add(
    SERGEY,
    '2026-11-23T13:35:00.000Z',
    'По предварительной заявке ЗВ-2026-0412 подготовили оценку для 12 000 м³/ч: ВЕРОСА-500-140, ориентировочная мощность привода 7,5 кВт при ΔP до 650 Па. Можете дополнить напор прямо в карточке заявки — пересчитаем рабочую точку за 15 минут.',
  );
  return {
    id: 'thread-north-gate',
    projectId: 'proj-north-gate',
    requestId: 'req-0412',
    section: 'ОВиК',
    subject: 'ЗВ-2026-0412 · ЛК «Северные Ворота» · уточнение напора П2',
    vezaSpecialist: 'Демо Инженер',
    vezaRole: 'Ведущий инженер ОВиК · ВЕЗА',
    vezaPhoneExt: '+7 (495) 980-07-48, доб. 214',
    unreadCount: 1,
    updatedAt: m.timestamp,
    turn: 'designer',
    messages: b.messages,
    rev: b.lastRev,
    readMarkers: {},
    vezaReadSeq: 1,
  };
}

// Длинная переписка: на ней проверяются окно рендера, подгрузка вверх,
// закрепление, ответы, правки, удалённое и непрочитанное.
function avicenna(): ChatThread {
  const b = new Builder('av');
  const days = [10, 11, 12, 13, 16, 17, 18, 19, 20, 23, 24, 25, 26];
  const qa: Array<[Author | typeof PAVEL, string]> = [
    [ANNA, 'Сергей, по П1-М нужен гигиенический класс чистоты — подскажите, какая секция фильтрации у вас стандартная.'],
    [SERGEY, 'Стандарт — F7 на входе и H13 финальной ступенью. Для операционных обычно ставят H14 в потолочном модуле, сама установка остаётся с H13.'],
    [ANNA, 'Поняла. Тогда #ОВиК закладываем H13, H14 — в потолочные модули у АР. Напор на секции фильтров примем по конечному сопротивлению?'],
    [SERGEY, 'Да, по конечному — иначе вентилятор не вытянет, когда фильтры забьются. Для H13 это около 450 Па, для F7 — 250 Па.'],
    [PAVEL, 'Добавил в расчёт сети потери на фильтрах, итоговое ΔP получилось 540 Па. Проверьте, пожалуйста, #поз-1.'],
    [SERGEY, 'Проверил #поз-1: рабочая точка внутри зоны, запас по напору 12 %. Всё в порядке.'],
    [ANNA, 'Отлично. Теперь про шум: в заключении требуется не выше 45 дБА в соседних помещениях. Шумоглушители идут в комплекте?'],
    [SERGEY, 'Нет, глушители — отдельной позицией. Для вашего случая нужны два по 1 000 мм на нагнетании. Я добавлю их в #З-399, проверьте.'],
    [ANNA, 'Посмотрела, добавили. Заглушки на резервный расход тоже нужны, их забыли указать.'],
    [SERGEY, 'Понял, дополню спецификацию и вышлю на согласование сегодня до 17:00.'],
  ];
  let i = 0;
  let pinnedSet = false;
  for (const day of days) {
    const per = day === 25 ? 6 : 12;
    for (let k = 0; k < per; k += 1) {
      const [author, text] = qa[i % qa.length];
      const hh = 9 + Math.floor(k / 2) + (k % 2 === 0 ? 0 : 0);
      const mm = (k % 2) * 25 + (day % 20);
      const m = b.add(author, at(day, hh, mm), `${text}${i >= qa.length ? ` (уточнение ${i - qa.length + 1})` : ''}`);
      if (!pinnedSet && i === 3) {
        m.pinnedAt = at(day, hh, mm + 1);
        pinnedSet = true;
      }
      if (i % 17 === 9) {
        const target = b.messages[b.messages.length - 2];
        if (target) m.replyToId = target.id;
      }
      i += 1;
    }
    if (day === 18) {
      b.system(at(day, 18, 0), 'Заявка переведена в статус «Проверка ВЕЗА»');
    }
  }
  const edited = b.messages.find((m) => m.seq === 24);
  if (edited) {
    edited.editedAt = '2026-11-12T09:40:00.000Z';
    edited.rev = (edited.rev ?? 0) + 0;
  }
  const dead = b.messages.find((m) => m.seq === 31);
  if (dead) {
    dead.text = '';
    dead.deletedAt = '2026-11-13T10:00:00.000Z';
  }
  // Свежие: три непрочитанных от ВЕЗА с упоминанием.
  b.add(SERGEY, at(26, 15, 5), 'Анна, Павел — выслал обновлённую спецификацию на #З-399, нужны ваши замечания по #поз-2 до конца дня.', {
    mentions: ['u-designer-owner'],
  });
  b.add(ELENA, at(26, 15, 40), 'Коллеги, срок поставки уточнила: 6 недель с момента подписания. Подтверждаю по счёту.', {
    attachments: [
      {
        type: 'request',
        refId: 'req-0399',
        label: 'Заявка ЗВ-2026-0399 · П1-М',
        meta: 'Предложение готово',
      },
    ],
  });
  b.add(SERGEY, at(26, 16, 2), 'И ещё: приложил чертёж габаритов под согласование с АР.', { attachments: [DWG] });
  const last = b.messages[b.messages.length - 1];
  return {
    id: 'thread-avicenna',
    projectId: 'proj-avicenna',
    requestId: 'req-0399',
    section: 'ОВиК',
    subject: 'ЗВ-2026-0399 · МЦ «Авиценна» · П1-М, фильтры и шум',
    vezaSpecialist: 'Демо Инженер',
    vezaRole: 'Ведущий инженер ОВиК · ВЕЗА',
    vezaPhoneExt: '+7 (495) 980-07-48, доб. 214',
    unreadCount: 3,
    updatedAt: last.timestamp,
    turn: 'designer',
    messages: b.messages,
    rev: b.lastRev,
    readMarkers: { 'u-designer-owner': b.messages.length - 3 },
    vezaReadSeq: b.messages.length - 4,
  };
}

export function buildInitialThreads(): ChatThread[] {
  return [nevsky(), northGate(), avicenna()];
}
