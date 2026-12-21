import React from 'react';
import turbineCasingImg from '../assets/veza-turbine-casing.webp';
import turbineRotorImg from '../assets/veza-turbine-rotor.webp';

export interface VortexLoaderProps {
  title?: string;
  subtitle?: string;
  fullScreen?: boolean;
  className?: string;
}

export const VortexLoader: React.FC<VortexLoaderProps> = ({
  title = 'Вход в кабинет…',
  subtitle,
  fullScreen = true,
  className = '',
}) => {
  const card = (
    <section
      aria-label="Окно загрузки"
      aria-busy="true"
      role="status"
      className={[
        'veza-loader-card relative w-full max-w-[340px] rounded-2xl border border-[var(--line)] bg-[var(--surface)] shadow-[var(--shadow-win)] p-7 flex flex-col items-center text-center gap-6',
        !fullScreen ? className : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {/* Строгая шапка ВЕЗА LKOUT */}
      <div className="w-full flex items-center justify-center gap-2">
        <span className="w-6 h-6 rounded-md bg-[var(--accent)] text-[var(--accent-on)] flex items-center justify-center text-[12px] font-bold">
          В
        </span>
        <span className="text-[13px] font-semibold tracking-[-0.01em] text-[var(--text)]">
          ВЕЗА
        </span>
        <span className="font-mono-tech text-[10.5px] uppercase tracking-[0.08em] text-[var(--text-3)]">
          LKOUT
        </span>
      </div>

      {/* Чистый 3D-вентилятор без лишних эффектов */}
      <div className="relative w-52 h-52 sm:w-56 sm:h-56 flex items-center justify-center select-none">
        {/* Сквозной просвет канала в тон заднего фона */}
        <div
          aria-hidden="true"
          className="absolute inset-[17%] rounded-full bg-[var(--desk)] shadow-[inset_0_4px_12px_rgba(10,26,18,0.16)] dark:shadow-[inset_0_5px_14px_rgba(0,0,0,0.55)]"
        />

        {/* Вращающаяся 3D-крыльчатка */}
        <img
          src={turbineRotorImg}
          alt=""
          aria-hidden="true"
          decoding="async"
          draggable={false}
          className="anim-turbine-rotor pointer-events-none absolute inset-0 w-full h-full object-contain drop-shadow-[0_3px_6px_rgba(12,32,20,0.2)]"
        />

        {/* Неподвижный металлический CNC-корпус поверх лопаток */}
        <img
          src={turbineCasingImg}
          alt=""
          aria-hidden="true"
          decoding="async"
          draggable={false}
          className="pointer-events-none relative z-10 w-full h-full object-contain drop-shadow-[0_10px_18px_rgba(10,24,16,0.18)] dark:drop-shadow-[0_12px_22px_rgba(0,0,0,0.5)]"
        />
      </div>

      {/* Статус и подпись */}
      <div className="flex flex-col items-center gap-1.5 w-full">
        <h2 className="text-[14.5px] font-semibold tracking-[-0.01em] text-[var(--text)] leading-snug">
          {title}
        </h2>
        {subtitle && (
          <p className="max-w-full truncate font-mono-tech text-[11px] text-[var(--text-2)]">
            {subtitle}
          </p>
        )}
      </div>

      {/* Тонкая спокойная полоса прогресса */}
      <div className="relative w-full h-[3px] rounded-full bg-[var(--line)] overflow-hidden">
        <div
          aria-hidden="true"
          className="anim-veza-flow-bar absolute inset-y-0 w-[38%] rounded-full bg-[var(--accent)]"
        />
      </div>
    </section>
  );

  if (!fullScreen) {
    return card;
  }

  return (
    <div
      className={[
        'min-h-screen w-full flex items-center justify-center p-4 sm:p-8 bg-[var(--desk)]',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {card}
    </div>
  );
};

export default VortexLoader;
