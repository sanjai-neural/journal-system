import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

/** The current page is last, has no link, and carries `aria-current="page"`. */
export const Breadcrumb: React.FC<{ items: BreadcrumbItem[] }> = ({ items }) => (
  <nav aria-label="Breadcrumb" className="text-xs text-slate-500">
    <ol className="flex flex-wrap items-center gap-1">
      {items.map((item, i) => {
        const isLast = i === items.length - 1;
        return (
          <li key={`${item.label}-${i}`} className="flex items-center gap-1">
            {item.href && !isLast ? (
              <Link to={item.href} className="hover:text-accent-700 hover:underline">
                {item.label}
              </Link>
            ) : (
              <span
                aria-current={isLast ? 'page' : undefined}
                className={isLast ? 'font-medium text-slate-700' : ''}
              >
                {item.label}
              </span>
            )}
            {!isLast ? <ChevronRight className="h-3 w-3" aria-hidden="true" /> : null}
          </li>
        );
      })}
    </ol>
  </nav>
);
