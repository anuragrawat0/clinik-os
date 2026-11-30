DO $$
DECLARE
  tenant_id uuid;
  aliases CONSTANT jsonb := '{
    "asia/calcutta": "Asia/Kolkata",
    "europe/kiev": "Europe/Kyiv",
    "asia/saigon": "Asia/Ho_Chi_Minh",
    "asia/katmandu": "Asia/Kathmandu",
    "asia/rangoon": "Asia/Yangon",
    "america/buenos_aires": "America/Argentina/Buenos_Aires",
    "etc/utc": "UTC",
    "etc/gmt": "UTC"
  }';
BEGIN
  UPDATE organizations
    SET default_timezone = aliases ->> lower(default_timezone)
    WHERE aliases ? lower(default_timezone);

  -- Branches have forced RLS, including for the migration role.
  FOR tenant_id IN SELECT id FROM organizations LOOP
    PERFORM set_config('app.current_org_id', tenant_id::text, true);
    UPDATE branches
      SET timezone = aliases ->> lower(timezone)
      WHERE organization_id = tenant_id AND aliases ? lower(timezone);
  END LOOP;
END;
$$;
