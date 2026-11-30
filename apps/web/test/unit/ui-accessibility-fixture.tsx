import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import { FormField } from '@/components/ui/form-field';
import { Input } from '@/components/ui/input';
import { Confirm, FormDialog } from '@/features/m1/ui';

const options = [
  { value: 'A', label: 'Branch A' },
  { value: 'B', label: 'Branch B' },
  { value: 'C', label: 'Branch C' },
];
const action = async () => {};

function Fixture() {
  const [dialog, setDialog] = useState('');
  const [branch, setBranch] = useState('');
  const onClose = () => setDialog('');

  return (
    <>
      <Button type="button" onClick={() => setDialog('edit')}>
        Edit branch
      </Button>
      <Button type="button" onClick={() => setDialog('remove')}>
        Remove member
      </Button>
      {dialog === 'edit' && (
        <FormDialog title="Edit branch" submit="Save" onClose={onClose} action={action}>
          <FormField label="Name" error="Enter a branch name.">
            {(props) => <Input {...props} name="name" required />}
          </FormField>
        </FormDialog>
      )}
      {dialog === 'remove' && (
        <Confirm
          title="Remove member"
          message="This ends their session."
          submit="Remove"
          onClose={onClose}
          action={action}
        />
      )}
      <FormField label="Assigned branch">
        {(props) => (
          <Combobox
            {...props}
            value={branch}
            onValueChange={setBranch}
            name="branch"
            options={options}
            placeholder="Choose branch"
            searchLabel="Search branches"
          />
        )}
      </FormField>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('The browser fixture requires a root element.');

createRoot(root).render(
  <QueryClientProvider client={new QueryClient()}>
    <Fixture />
  </QueryClientProvider>,
);
