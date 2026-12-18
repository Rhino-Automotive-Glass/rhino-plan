-- Local test data only. One user per role, plus "norole", as <name>@example.test.
-- The password is not a secret: it exists only in the throwaway local database.
DO $$
DECLARE
  names constant text[] := ARRAY['super_admin', 'admin', 'editor', 'quality_assurance', 'approver', 'viewer', 'norole'];
  uid uuid;
BEGIN
  DELETE FROM auth.users WHERE email LIKE '%@example.test';

  FOR i IN 1 .. cardinality(names) LOOP
    uid := ('00000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid;

    INSERT INTO auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change_token_new, email_change
    ) VALUES (
      '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
      names[i] || '@example.test', extensions.crypt('local-only-pw', extensions.gen_salt('bf')),
      now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
    );

    INSERT INTO auth.identities (
      id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
    ) VALUES (
      gen_random_uuid(), uid, uid::text, 'email',
      jsonb_build_object('sub', uid::text, 'email', names[i] || '@example.test', 'email_verified', true),
      now(), now(), now()
    );

    INSERT INTO public.user_roles (user_id, role_id)
    SELECT uid, r.id FROM public.roles r WHERE r.name = names[i];
  END LOOP;
END $$;

-- Two origin sheets from Rhino Origin, to link tasks to.
INSERT INTO public.origin_sheets (id, user_id, rhino_code, descripcion)
VALUES
  ('HO-TEST-1', '00000000-0000-4000-8000-000000000002', 'RC-0001', 'Parabrisas de prueba'),
  ('HO-TEST-2', '00000000-0000-4000-8000-000000000002', 'RC-0002', 'Medallón de prueba');
