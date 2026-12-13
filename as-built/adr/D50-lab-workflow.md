# D50 · Lab orders and results

The encounter doctor creates orders during an open visit and selects one or more tests from the shared LOINC list. The API validates LOINC format. The database authorship foreign key links orders to the encounter doctor.

An order starts `ordered`. The doctor can record specimen collection. Entering the first of several pending results also moves the order to `specimen_collected`. Entering the last result moves it to `resulted`. Cancellation is available while an order has zero results and marks its tests cancelled. The ordering doctor can enter results after encounter closure.

Correction stores a reason on the original observation, marks it `entered_in_error`, and inserts an amended observation in the same transaction. The `error_reason` column retains the explanation with the observation. The ordering doctor can release an eligible result once. The transactional lab release event carries only IDs.

Doctors can read results across branches within the organization. Receptionists can read a separate appointment lab-status view for their branches. Its projection contains order IDs, test IDs and statuses. Both reads use D46.
