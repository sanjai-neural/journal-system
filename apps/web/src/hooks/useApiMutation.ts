import { useMutation, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useToast } from '../components/ui/Toast.js';
import { toErrorMessage } from '../utils/errors.js';

interface Options<TData, TVars> {
  /** Query keys (prefix match) to invalidate after success. */
  invalidate?: QueryKey[];
  success?: string | ((data: TData, vars: TVars) => string);
  /** Suppress the automatic error toast (callers that render inline errors). */
  silentError?: boolean;
  onSuccess?: (data: TData, vars: TVars) => void;
}

/** TanStack mutation with consistent toast feedback and cache invalidation. */
export function useApiMutation<TVars = void, TData = unknown>(
  fn: (vars: TVars) => Promise<TData>,
  options: Options<TData, TVars> = {},
) {
  const queryClient = useQueryClient();
  const toast = useToast();

  return useMutation<TData, Error, TVars>({
    mutationFn: fn,
    onSuccess: (data, vars) => {
      for (const key of options.invalidate ?? []) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
      if (options.success) {
        toast.success(
          typeof options.success === 'function' ? options.success(data, vars) : options.success,
        );
      }
      options.onSuccess?.(data, vars);
    },
    onError: (error) => {
      if (!options.silentError) toast.error(toErrorMessage(error));
    },
  });
}
