// Hand-written to match supabase/migrations column for column, in the shape that
// `supabase gen types typescript` produces. `pnpm db:types` replaces this file once a project
// exists; do not edit it by hand after that. Keep it in step with the migrations until then.

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  public: {
    Tables: {
      featured_waitlist: {
        Row: {
          cause_area: string | null;
          created_at: string;
          email: string;
          id: string;
          org_id: string | null;
          updated_at: string;
        };
        Insert: {
          cause_area?: string | null;
          created_at?: string;
          email: string;
          id?: string;
          org_id?: string | null;
          updated_at?: string;
        };
        Update: {
          cause_area?: string | null;
          created_at?: string;
          email?: string;
          id?: string;
          org_id?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'featured_waitlist_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      import_logs: {
        Row: {
          counts: Json | null;
          created_at: string;
          finished_at: string | null;
          id: string;
          note: string | null;
          source: string | null;
          started_at: string;
          updated_at: string;
        };
        Insert: {
          counts?: Json | null;
          created_at?: string;
          finished_at?: string | null;
          id?: string;
          note?: string | null;
          source?: string | null;
          started_at?: string;
          updated_at?: string;
        };
        Update: {
          counts?: Json | null;
          created_at?: string;
          finished_at?: string | null;
          id?: string;
          note?: string | null;
          source?: string | null;
          started_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      import_review: {
        Row: {
          city: string | null;
          created_at: string;
          ein: string | null;
          id: string;
          name: string | null;
          raw: Json | null;
          reason: string | null;
          resolved: boolean;
          updated_at: string;
          zip: string | null;
        };
        Insert: {
          city?: string | null;
          created_at?: string;
          ein?: string | null;
          id?: string;
          name?: string | null;
          raw?: Json | null;
          reason?: string | null;
          resolved?: boolean;
          updated_at?: string;
          zip?: string | null;
        };
        Update: {
          city?: string | null;
          created_at?: string;
          ein?: string | null;
          id?: string;
          name?: string | null;
          raw?: Json | null;
          reason?: string | null;
          resolved?: boolean;
          updated_at?: string;
          zip?: string | null;
        };
        Relationships: [];
      };
      memberships: {
        Row: {
          created_at: string;
          current_period_end: string | null;
          featured_addon: boolean;
          id: string;
          org_id: string;
          posts_per_year: number | null;
          status: string;
          status_changed_at: string;
          stripe_customer_id: string | null;
          stripe_subscription_id: string | null;
          tier: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          current_period_end?: string | null;
          featured_addon?: boolean;
          id?: string;
          org_id: string;
          posts_per_year?: number | null;
          status: string;
          status_changed_at?: string;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          tier: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          current_period_end?: string | null;
          featured_addon?: boolean;
          id?: string;
          org_id?: string;
          posts_per_year?: number | null;
          status?: string;
          status_changed_at?: string;
          stripe_customer_id?: string | null;
          stripe_subscription_id?: string | null;
          tier?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'memberships_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: true;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      news_items: {
        Row: {
          body: string | null;
          category: string | null;
          created_at: string;
          excerpt: string | null;
          external: boolean;
          featured: boolean;
          headline: string;
          id: string;
          // Not null default false in the 20261028000100 migration. Optional here until every
          // NewsItem row builder in the News, home and data tests sets it; then drop the ?.
          moderated?: boolean;
          org_id: string | null;
          published_at: string | null;
          rss_guid: string | null;
          slug: string | null;
          source: string;
          status: string;
          updated_at: string;
          url: string | null;
        };
        Insert: {
          body?: string | null;
          category?: string | null;
          created_at?: string;
          excerpt?: string | null;
          external?: boolean;
          featured?: boolean;
          headline: string;
          id?: string;
          moderated?: boolean;
          org_id?: string | null;
          published_at?: string | null;
          rss_guid?: string | null;
          slug?: string | null;
          source?: string;
          status?: string;
          updated_at?: string;
          url?: string | null;
        };
        Update: {
          body?: string | null;
          category?: string | null;
          created_at?: string;
          excerpt?: string | null;
          external?: boolean;
          featured?: boolean;
          headline?: string;
          id?: string;
          moderated?: boolean;
          org_id?: string | null;
          published_at?: string | null;
          rss_guid?: string | null;
          slug?: string | null;
          source?: string;
          status?: string;
          updated_at?: string;
          url?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'news_items_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      org_claims: {
        Row: {
          created_at: string;
          evidence_path: string | null;
          id: string;
          method: string;
          note: string | null;
          org_id: string;
          reviewed_at: string | null;
          reviewed_by: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          evidence_path?: string | null;
          id?: string;
          method: string;
          note?: string | null;
          org_id: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          evidence_path?: string | null;
          id?: string;
          method?: string;
          note?: string | null;
          org_id?: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'org_claims_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'org_claims_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'org_claims_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
      organizations: {
        Row: {
          // The source columns and filings_checked_at (20261110000100) are optional here so the code
          // can ship before the migration; the next `pnpm db:types` makes them required.
          admin_hidden: boolean;
          cause_areas: string[];
          cities_served: string[];
          city: string | null;
          city_normalized: string | null;
          claimed_by: string | null;
          countywide: boolean;
          created_at: string;
          description: string | null;
          description_source?: string | null;
          donate_url: string | null;
          donate_url_source?: string | null;
          donor_match_eligible: boolean;
          ein: string;
          featured: boolean;
          featured_comped: boolean;
          filing_removed?: string[];
          filings_checked_at?: string | null;
          foundation_code: string | null;
          founding_partner: boolean;
          id: string;
          irs_last_seen_at: string | null;
          irs_status: string;
          logo_path: string | null;
          match_vector: Json | null;
          merged_into: string | null;
          mission: string | null;
          mission_source?: string | null;
          name: string;
          ntee_code: string | null;
          phone: string | null;
          propublica_checked_at: string | null;
          propublica_url: string | null;
          revenue_amount: number | null;
          revenue_band: string | null;
          revenue_source: string;
          revenue_tax_period: string | null;
          ruling_year: number | null;
          search_tsv: unknown | null;
          slug: string;
          sort_name: string | null;
          source: string;
          state: string | null;
          street: string | null;
          subsection: string | null;
          updated_at: string;
          vector_source?: string | null;
          verified: boolean;
          // Optional until the row builders in src/lib/data, src/lib/irs and src/lib/stripe set it
          // (0700 migration); the next `pnpm db:types` makes it required here and adds it to Insert.
          verified_at?: string | null;
          website: string | null;
          website_source?: string | null;
          zip: string | null;
        };
        Insert: {
          admin_hidden?: boolean;
          cause_areas?: string[];
          cities_served?: string[];
          city?: string | null;
          city_normalized?: string | null;
          claimed_by?: string | null;
          countywide?: boolean;
          created_at?: string;
          description?: string | null;
          description_source?: string | null;
          donate_url?: string | null;
          donate_url_source?: string | null;
          donor_match_eligible?: boolean;
          ein: string;
          featured?: boolean;
          featured_comped?: boolean;
          filing_removed?: string[];
          filings_checked_at?: string | null;
          foundation_code?: string | null;
          founding_partner?: boolean;
          id?: string;
          irs_last_seen_at?: string | null;
          irs_status?: string;
          logo_path?: string | null;
          match_vector?: Json | null;
          merged_into?: string | null;
          mission?: string | null;
          mission_source?: string | null;
          name: string;
          ntee_code?: string | null;
          phone?: string | null;
          propublica_checked_at?: string | null;
          propublica_url?: string | null;
          revenue_amount?: number | null;
          revenue_band?: string | null;
          revenue_source?: string;
          revenue_tax_period?: string | null;
          ruling_year?: number | null;
          search_tsv?: never;
          slug: string;
          sort_name?: string | null;
          source?: string;
          state?: string | null;
          street?: string | null;
          subsection?: string | null;
          updated_at?: string;
          vector_source?: string | null;
          verified?: boolean;
          // verified_at is left out until OrganizationSeedRow in src/lib/irs/run-import.ts, which
          // requires every insertable column, sets it; no insert writes it today.
          website?: string | null;
          website_source?: string | null;
          zip?: string | null;
        };
        Update: {
          admin_hidden?: boolean;
          cause_areas?: string[];
          cities_served?: string[];
          city?: string | null;
          city_normalized?: string | null;
          claimed_by?: string | null;
          countywide?: boolean;
          created_at?: string;
          description?: string | null;
          description_source?: string | null;
          donate_url?: string | null;
          donate_url_source?: string | null;
          donor_match_eligible?: boolean;
          ein?: string;
          featured?: boolean;
          featured_comped?: boolean;
          filing_removed?: string[];
          filings_checked_at?: string | null;
          foundation_code?: string | null;
          founding_partner?: boolean;
          id?: string;
          irs_last_seen_at?: string | null;
          irs_status?: string;
          logo_path?: string | null;
          match_vector?: Json | null;
          merged_into?: string | null;
          mission?: string | null;
          mission_source?: string | null;
          name?: string;
          ntee_code?: string | null;
          phone?: string | null;
          propublica_checked_at?: string | null;
          propublica_url?: string | null;
          revenue_amount?: number | null;
          revenue_band?: string | null;
          revenue_source?: string;
          revenue_tax_period?: string | null;
          ruling_year?: number | null;
          search_tsv?: never;
          slug?: string;
          sort_name?: string | null;
          source?: string;
          state?: string | null;
          street?: string | null;
          subsection?: string | null;
          updated_at?: string;
          vector_source?: string | null;
          verified?: boolean;
          verified_at?: string | null;
          website?: string | null;
          website_source?: string | null;
          zip?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'organizations_claimed_by_fkey';
            columns: ['claimed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organizations_merged_into_fkey';
            columns: ['merged_into'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      policy_positions: {
        Row: {
          ask_md: string | null;
          created_at: string;
          deadline: string | null;
          evidence_md: string | null;
          id: string;
          position_md: string | null;
          slug: string;
          status: string;
          summary: string | null;
          title: string;
          updated_at: string;
        };
        Insert: {
          ask_md?: string | null;
          created_at?: string;
          deadline?: string | null;
          evidence_md?: string | null;
          id?: string;
          position_md?: string | null;
          slug: string;
          status?: string;
          summary?: string | null;
          title: string;
          updated_at?: string;
        };
        Update: {
          ask_md?: string | null;
          created_at?: string;
          deadline?: string | null;
          evidence_md?: string | null;
          id?: string;
          position_md?: string | null;
          slug?: string;
          status?: string;
          summary?: string | null;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          created_at: string;
          email: string | null;
          full_name: string | null;
          id: string;
          org_id: string | null;
          role: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          email?: string | null;
          full_name?: string | null;
          id: string;
          org_id?: string | null;
          role?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          email?: string | null;
          full_name?: string | null;
          id?: string;
          org_id?: string | null;
          role?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'profiles_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      quiz_results: {
        Row: {
          answers: Json;
          created_at: string;
          donor_vector: Json | null;
          email: string | null;
          featured_org_ids: string[];
          id: string;
          question_bank_version: number;
          result_org_ids: string[];
          // Added by the 20261028000100 migration. Optional here until every QuizResult row
          // builder in the Donor Match tests sets it; then drop the ?.
          shown_count?: number | null;
          updated_at: string;
        };
        Insert: {
          answers?: Json;
          created_at?: string;
          donor_vector?: Json | null;
          email?: string | null;
          featured_org_ids?: string[];
          id?: string;
          question_bank_version: number;
          result_org_ids?: string[];
          shown_count?: number | null;
          updated_at?: string;
        };
        Update: {
          answers?: Json;
          created_at?: string;
          donor_vector?: Json | null;
          email?: string | null;
          featured_org_ids?: string[];
          id?: string;
          question_bank_version?: number;
          result_org_ids?: string[];
          shown_count?: number | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      rss_feeds: {
        Row: {
          created_at: string;
          error_count: number;
          etag: string | null;
          id: string;
          last_fetched_at: string | null;
          last_modified: string | null;
          last_status: string | null;
          org_id: string;
          updated_at: string;
          url: string;
        };
        Insert: {
          created_at?: string;
          error_count?: number;
          etag?: string | null;
          id?: string;
          last_fetched_at?: string | null;
          last_modified?: string | null;
          last_status?: string | null;
          org_id: string;
          updated_at?: string;
          url: string;
        };
        Update: {
          created_at?: string;
          error_count?: number;
          etag?: string | null;
          id?: string;
          last_fetched_at?: string | null;
          last_modified?: string | null;
          last_status?: string | null;
          org_id?: string;
          updated_at?: string;
          url?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'rss_feeds_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      settings: {
        Row: {
          created_at: string;
          key: string;
          updated_at: string;
          value: Json;
        };
        Insert: {
          created_at?: string;
          key: string;
          updated_at?: string;
          value: Json;
        };
        Update: {
          created_at?: string;
          key?: string;
          updated_at?: string;
          value?: Json;
        };
        Relationships: [];
      };
      sign_ons: {
        Row: {
          created_at: string;
          id: string;
          org_id: string;
          position_id: string;
          signed_at: string;
          signed_by: string | null;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          org_id: string;
          position_id: string;
          signed_at?: string;
          signed_by?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          org_id?: string;
          position_id?: string;
          signed_at?: string;
          signed_by?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'sign_ons_org_id_fkey';
            columns: ['org_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'sign_ons_position_id_fkey';
            columns: ['position_id'];
            isOneToOne: false;
            referencedRelation: 'policy_positions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'sign_ons_signed_by_fkey';
            columns: ['signed_by'];
            isOneToOne: false;
            referencedRelation: 'profiles';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      // 20261110000100: the IRS filing import's write, for the service role only. Returns the field
      // names it wrote, and cleared:<field> for each website or Donate link it took back.
      apply_filing_enrichment: {
        Args: {
          p_org_id: string;
          p_patch: Json;
          p_expected_vector?: Json;
          p_expected_cause_areas?: string[];
          p_clear?: string[];
        };
        Returns: string[];
      };
      can_sign_on: {
        Args: { org_id: string };
        Returns: boolean;
      };
      // 20261028000200: the display labels of a cause_areas array, joined by spaces; null when
      // none of the keys is a cause area. search_tsv indexes them beside the keys.
      cause_area_labels: {
        Args: { keys: string[] };
        Returns: string;
      };
      // 20261028000200: the ten cause areas of SPEC 6.3 with their labels (src/data/cause-areas.ts).
      cause_areas: {
        Args: Record<PropertyKey, never>;
        Returns: {
          key: string;
          label: string;
        }[];
      };
      // 20261028000300, redefined by 20261110000100: whether the caller's confirmed sign-in email is
      // at the organization's website host or a subdomain of it, and the website is a home page.
      // org_claims_own_insert requires it of an email domain claim. Signed-in callers and the
      // service role only.
      claim_email_domain_matches: {
        Args: { org_id: string };
        Returns: boolean;
      };
      // Service role only since 20261028000300.
      featured_membership_active: {
        Args: { org_id: string };
        Returns: boolean;
      };
      immutable_array_to_string: {
        Args: { parts: string[]; separator: string };
        Returns: string;
      };
      is_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
      match_candidates: {
        Args: Record<PropertyKey, never>;
        Returns: {
          id: string;
          slug: string;
          name: string;
          city_normalized: string | null;
          cities_served: string[];
          countywide: boolean;
          featured: boolean;
          founding_partner: boolean;
          donor_match_eligible: boolean;
          irs_status: string;
          match_vector: Json | null;
          featured_active: boolean;
          // Since 20261028000400.
          verified: boolean;
          // Since 20261110000100. A database that has not run it leaves this out, which reads as false.
          can_act: boolean;
        }[];
      };
      // Since 20261028000300 a signed-in caller gets an answer only about their own organization
      // (false for any other); an admin and the service role get every one.
      membership_in_good_standing: {
        Args: { org_id: string };
        Returns: boolean;
      };
      my_org_id: {
        Args: Record<PropertyKey, never>;
        Returns: string | null;
      };
      // Since 20261028000300 a signed-in caller gets a count only for their own organization (0 for
      // any other); an admin and the service role get every one.
      news_quota_used: {
        Args: { org_id: string };
        Returns: number;
      };
      organization_by_slug: {
        Args: { slug: string };
        Returns: {
          admin_hidden: boolean;
          cause_areas: string[];
          cities_served: string[];
          city: string | null;
          city_normalized: string | null;
          claimed_by: string | null;
          countywide: boolean;
          created_at: string;
          description: string | null;
          description_source?: string | null;
          donate_url: string | null;
          donate_url_source?: string | null;
          donor_match_eligible: boolean;
          ein: string;
          featured: boolean;
          featured_comped: boolean;
          filing_removed?: string[];
          filings_checked_at?: string | null;
          foundation_code: string | null;
          founding_partner: boolean;
          id: string;
          irs_last_seen_at: string | null;
          irs_status: string;
          logo_path: string | null;
          match_vector: Json | null;
          merged_into: string | null;
          mission: string | null;
          mission_source?: string | null;
          name: string;
          ntee_code: string | null;
          phone: string | null;
          propublica_checked_at: string | null;
          propublica_url: string | null;
          revenue_amount: number | null;
          revenue_band: string | null;
          revenue_source: string;
          revenue_tax_period: string | null;
          ruling_year: number | null;
          search_tsv: unknown | null;
          slug: string;
          sort_name: string | null;
          source: string;
          state: string | null;
          street: string | null;
          subsection: string | null;
          updated_at: string;
          vector_source?: string | null;
          verified: boolean;
          verified_at?: string | null;
          website: string | null;
          website_source?: string | null;
          zip: string | null;
        }[];
        SetofOptions: {
          from: '*';
          to: 'organizations';
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      reconcile_featured: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      // cities (20261028000100) takes every place a city option covers; a row in city or in any of
      // cities matches. Admin-hidden organizations never come back.
      search_organizations: {
        Args: {
          q?: string;
          causes?: string[];
          city?: string;
          cities?: string[];
          verified_only?: boolean;
          size?: string;
          page?: number;
          per_page?: number;
        };
        Returns: {
          id: string;
          slug: string;
          name: string;
          city_normalized: string | null;
          revenue_band: string | null;
          cause_areas: string[];
          mission: string | null;
          verified: boolean;
          featured: boolean;
          updated_at: string;
          total_count: number;
        }[];
      };
      settings_get: {
        Args: { keys: string[] };
        Returns: {
          key: string;
          value: Json;
        }[];
      };
      sign_on_count: {
        Args: { position_id: string };
        Returns: number;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof DatabaseWithoutInternals, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    ? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
    ? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
