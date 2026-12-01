import { redirect } from 'next/navigation';

export default function FinanceIndex() {
  redirect('/admin/finance/overview');
}
