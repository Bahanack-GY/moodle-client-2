import { useId } from 'react';
import { Search01Icon } from '@hugeicons/core-free-icons';
import { Icon } from '../../components/ui/icon.tsx';
import { inputClass } from '../../components/ui/field.tsx';
import { cn } from '../../lib/utils.ts';

/** Filter field with a leading Search01Icon and a visually hidden label. */
export function SearchInput({
  label,
  value,
  onChange,
  placeholder,
  className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn('relative', className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Icon icon={Search01Icon} size={18} className="pointer-events-none absolute start-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input
        id={id}
        type="search"
        value={value}
        placeholder={placeholder ?? label}
        onChange={(e) => onChange(e.target.value)}
        className={cn(inputClass, 'ps-11 text-body-sm')}
      />
    </div>
  );
}
