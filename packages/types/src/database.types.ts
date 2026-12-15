export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: '14.5';
  };
  public: {
    Tables: {
      organizations: {
        Row: {
          created_at: string;
          currency: string;
          enabled_modules: string[];
          id: string;
          inn: string | null;
          is_active: boolean;
          name: string;
          plan: string;
          settings: Json;
          slug: string;
          timezone: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          currency?: string;
          enabled_modules?: string[];
          id?: string;
          inn?: string | null;
          is_active?: boolean;
          name: string;
          plan?: string;
          settings?: Json;
          slug: string;
          timezone?: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          currency?: string;
          enabled_modules?: string[];
          id?: string;
          inn?: string | null;
          is_active?: boolean;
          name?: string;
          plan?: string;
          settings?: Json;
          slug?: string;
          timezone?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      organization_members: {
        Row: {
          created_at: string;
          id: string;
          is_active: boolean;
          organization_id: string;
          roles: Database['public']['Enums']['user_role'][];
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          is_active?: boolean;
          organization_id: string;
          roles?: Database['public']['Enums']['user_role'][];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_active?: boolean;
          organization_id?: string;
          roles?: Database['public']['Enums']['user_role'][];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'organization_members_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'organization_members_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      organization_integrations: {
        Row: {
          config: Json;
          created_at: string;
          encrypted_secrets: string | null;
          id: string;
          is_enabled: boolean;
          organization_id: string;
          provider: string;
          updated_at: string;
        };
        Insert: {
          config?: Json;
          created_at?: string;
          encrypted_secrets?: string | null;
          id?: string;
          is_enabled?: boolean;
          organization_id: string;
          provider: string;
          updated_at?: string;
        };
        Update: {
          config?: Json;
          created_at?: string;
          encrypted_secrets?: string | null;
          id?: string;
          is_enabled?: boolean;
          organization_id?: string;
          provider?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'organization_integrations_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      asset_types: {
        Row: {
          capacity_m: number | null;
          code: string;
          created_at: string | null;
          has_gps: boolean | null;
          id: string;
          name: string;
          notes: string | null;
          requires_odometer_photo: boolean | null;
        };
        Insert: {
          capacity_m?: number | null;
          code: string;
          created_at?: string | null;
          has_gps?: boolean | null;
          id?: string;
          name: string;
          notes?: string | null;
          requires_odometer_photo?: boolean | null;
        };
        Update: {
          capacity_m?: number | null;
          code?: string;
          created_at?: string | null;
          has_gps?: boolean | null;
          id?: string;
          name?: string;
          notes?: string | null;
          requires_odometer_photo?: boolean | null;
        };
        Relationships: [];
      };
      vehicle_telematics_state: {
        Row: {
          id: string;
          organization_id: string;
          asset_id: string;
          provider: string;
          external_unit_id: string | null;
          state: string;
          base_confirm_since: string | null;
          depart_confirm_count: number;
          transit_entered_at: string | null;
          last_msg_ts: number;
          last_lat: number | null;
          last_lon: number | null;
          last_speed: number | null;
          last_odometer_km: number | null;
          pending_stop_json: Json | null;
          locked_until: string | null;
          locked_by: string | null;
          updated_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          asset_id: string;
          provider?: string;
          external_unit_id?: string | null;
          state?: string;
          base_confirm_since?: string | null;
          depart_confirm_count?: number;
          transit_entered_at?: string | null;
          last_msg_ts?: number;
          last_lat?: number | null;
          last_lon?: number | null;
          last_speed?: number | null;
          last_odometer_km?: number | null;
          pending_stop_json?: Json | null;
          locked_until?: string | null;
          locked_by?: string | null;
          updated_at?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          asset_id?: string;
          provider?: string;
          external_unit_id?: string | null;
          state?: string;
          base_confirm_since?: string | null;
          depart_confirm_count?: number;
          transit_entered_at?: string | null;
          last_msg_ts?: number;
          last_lat?: number | null;
          last_lon?: number | null;
          last_speed?: number | null;
          last_odometer_km?: number | null;
          pending_stop_json?: Json | null;
          locked_until?: string | null;
          locked_by?: string | null;
          updated_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      telematics_events: {
        Row: {
          id: string;
          organization_id: string;
          asset_id: string;
          order_id: string | null;
          trip_id: string | null;
          source: string;
          decision: string;
          reason_code: string;
          reason_text: string;
          state_before: string | null;
          state_after: string | null;
          telemetry_snapshot: Json;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          asset_id: string;
          order_id?: string | null;
          trip_id?: string | null;
          source?: string;
          decision: string;
          reason_code: string;
          reason_text: string;
          state_before?: string | null;
          state_after?: string | null;
          telemetry_snapshot?: Json;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          asset_id?: string;
          order_id?: string | null;
          trip_id?: string | null;
          source?: string;
          decision?: string;
          reason_code?: string;
          reason_text?: string;
          state_before?: string | null;
          state_after?: string | null;
          telemetry_snapshot?: Json;
          created_at?: string;
        };
        Relationships: [];
      };
      telematics_geocode_cache: {
        Row: {
          id: string;
          organization_id: string;
          lat_grid: number;
          lon_grid: number;
          city: string;
          raw_address: string;
          name: string;
          is_service_stop: boolean;
          expires_at: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          lat_grid: number;
          lon_grid: number;
          city: string;
          raw_address: string;
          name: string;
          is_service_stop?: boolean;
          expires_at?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          organization_id?: string;
          lat_grid?: number;
          lon_grid?: number;
          city?: string;
          raw_address?: string;
          name?: string;
          is_service_stop?: boolean;
          expires_at?: string;
          created_at?: string;
        };
        Relationships: [];
      };
      assets: {
        Row: {
          asset_type_id: string;
          assigned_driver_id: string | null;
          created_at: string | null;
          current_book_value: number;
          id: string;
          inspection_expires_at: string | null;
          insurance_expires_at: string | null;
          legal_entity_id: string | null;
          monthly_fixed_cost: number;
          needs_update: boolean | null;
          notes: string | null;
          odometer_current: number;
          odometer_offset_km: number;
          opti24_card_number: string | null;
          reg_number: string;
          remaining_depreciation_months: number | null;
          short_name: string;
          sold_at: string | null;
          status: Database['public']['Enums']['asset_status'];
          updated_at: string | null;
          wialon_id: string | null;
          year: number | null;
        };
        Insert: {
          asset_type_id: string;
          assigned_driver_id?: string | null;
          created_at?: string | null;
          current_book_value?: number;
          id?: string;
          inspection_expires_at?: string | null;
          insurance_expires_at?: string | null;
          legal_entity_id?: string | null;
          monthly_fixed_cost?: number;
          needs_update?: boolean | null;
          notes?: string | null;
          odometer_current?: number;
          odometer_offset_km?: number;
          opti24_card_number?: string | null;
          reg_number: string;
          remaining_depreciation_months?: number | null;
          short_name: string;
          sold_at?: string | null;
          status?: Database['public']['Enums']['asset_status'];
          updated_at?: string | null;
          wialon_id?: string | null;
          year?: number | null;
        };
        Update: {
          asset_type_id?: string;
          assigned_driver_id?: string | null;
          created_at?: string | null;
          current_book_value?: number;
          id?: string;
          inspection_expires_at?: string | null;
          insurance_expires_at?: string | null;
          legal_entity_id?: string | null;
          monthly_fixed_cost?: number;
          needs_update?: boolean | null;
          notes?: string | null;
          odometer_current?: number;
          odometer_offset_km?: number;
          opti24_card_number?: string | null;
          reg_number?: string;
          remaining_depreciation_months?: number | null;
          short_name?: string;
          sold_at?: string | null;
          status?: Database['public']['Enums']['asset_status'];
          updated_at?: string | null;
          wialon_id?: string | null;
          year?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'assets_asset_type_id_fkey';
            columns: ['asset_type_id'];
            isOneToOne: false;
            referencedRelation: 'asset_types';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'assets_assigned_driver_id_fkey';
            columns: ['assigned_driver_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'assets_legal_entity_id_fkey';
            columns: ['legal_entity_id'];
            isOneToOne: false;
            referencedRelation: 'legal_entities';
            referencedColumns: ['id'];
          },
        ];
      };
      bank_debit_links: {
        Row: {
          allocated_amount: number;
          bank_operation_amount: number;
          bank_operation_date: string | null;
          bank_operation_desc: string | null;
          bank_operation_id: string;
          created_at: string;
          created_by: string | null;
          id: string;
          organization_id: string;
          transaction_id: string;
        };
        Insert: {
          allocated_amount: number;
          bank_operation_amount: number;
          bank_operation_date?: string | null;
          bank_operation_desc?: string | null;
          bank_operation_id: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          organization_id: string;
          transaction_id: string;
        };
        Update: {
          allocated_amount?: number;
          bank_operation_amount?: number;
          bank_operation_date?: string | null;
          bank_operation_desc?: string | null;
          bank_operation_id?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          organization_id?: string;
          transaction_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bank_debit_links_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'bank_debit_links_transaction_id_fkey';
            columns: ['transaction_id'];
            isOneToOne: false;
            referencedRelation: 'transactions';
            referencedColumns: ['id'];
          },
        ];
      };
      bank_debit_notifications: {
        Row: {
          amount: number;
          bank_operation_id: string;
          id: string;
          organization_id: string;
          recipient_max_id: string;
          sent_at: string;
        };
        Insert: {
          amount: number;
          bank_operation_id: string;
          id?: string;
          organization_id: string;
          recipient_max_id: string;
          sent_at?: string;
        };
        Update: {
          amount?: number;
          bank_operation_id?: string;
          id?: string;
          organization_id?: string;
          recipient_max_id?: string;
          sent_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'bank_debit_notifications_organization_id_fkey';
            columns: ['organization_id'];
            isOneToOne: false;
            referencedRelation: 'organizations';
            referencedColumns: ['id'];
          },
        ];
      };
      audit_log: {
        Row: {
          action: string;
          changed_at: string | null;
          changed_by: string | null;
          id: string;
          new_values: Json | null;
          old_values: Json | null;
          record_id: string;
          table_name: string;
        };
        Insert: {
          action: string;
          changed_at?: string | null;
          changed_by?: string | null;
          id?: string;
          new_values?: Json | null;
          old_values?: Json | null;
          record_id: string;
          table_name: string;
        };
        Update: {
          action?: string;
          changed_at?: string | null;
          changed_by?: string | null;
          id?: string;
          new_values?: Json | null;
          old_values?: Json | null;
          record_id?: string;
          table_name?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'audit_log_changed_by_fkey';
            columns: ['changed_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      cash_collections: {
        Row: {
          amount: number;
          collected_by: string;
          created_at: string;
          driver_id: string;
          id: string;
          note: string | null;
        };
        Insert: {
          amount: number;
          collected_by: string;
          created_at?: string;
          driver_id: string;
          id?: string;
          note?: string | null;
        };
        Update: {
          amount?: number;
          collected_by?: string;
          created_at?: string;
          driver_id?: string;
          id?: string;
          note?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'cash_collections_collected_by_fkey';
            columns: ['collected_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'cash_collections_driver_id_fkey';
            columns: ['driver_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      client_vehicle_maintenance_rules: {
        Row: {
          client_vehicle_id: string;
          created_at: string;
          id: string;
          interval_km: number | null;
          interval_months: number | null;
          is_active: boolean;
          last_done_at: string | null;
          last_done_km: number | null;
          updated_at: string;
          work_name: string;
        };
        Insert: {
          client_vehicle_id: string;
          created_at?: string;
          id?: string;
          interval_km?: number | null;
          interval_months?: number | null;
          is_active?: boolean;
          last_done_at?: string | null;
          last_done_km?: number | null;
          updated_at?: string;
          work_name: string;
        };
        Update: {
          client_vehicle_id?: string;
          created_at?: string;
          id?: string;
          interval_km?: number | null;
          interval_months?: number | null;
          is_active?: boolean;
          last_done_at?: string | null;
          last_done_km?: number | null;
          updated_at?: string;
          work_name?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'client_vehicle_maintenance_rules_client_vehicle_id_fkey';
            columns: ['client_vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'client_vehicles';
            referencedColumns: ['id'];
          },
        ];
      };
      client_vehicle_recommendations: {
        Row: {
          client_vehicle_id: string;
          created_at: string;
          created_by: string;
          done_at: string | null;
          done_by: string | null;
          due_date: string | null;
          due_km: number | null;
          id: string;
          is_done: boolean;
          service_order_id: string | null;
          text: string;
        };
        Insert: {
          client_vehicle_id: string;
          created_at?: string;
          created_by: string;
          done_at?: string | null;
          done_by?: string | null;
          due_date?: string | null;
          due_km?: number | null;
          id?: string;
          is_done?: boolean;
          service_order_id?: string | null;
          text: string;
        };
        Update: {
          client_vehicle_id?: string;
          created_at?: string;
          created_by?: string;
          done_at?: string | null;
          done_by?: string | null;
          due_date?: string | null;
          due_km?: number | null;
          id?: string;
          is_done?: boolean;
          service_order_id?: string | null;
          text?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'client_vehicle_recommendations_client_vehicle_id_fkey';
            columns: ['client_vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'client_vehicles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'client_vehicle_recommendations_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'client_vehicle_recommendations_done_by_fkey';
            columns: ['done_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'client_vehicle_recommendations_service_order_id_fkey';
            columns: ['service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
        ];
      };
      client_vehicles: {
        Row: {
          brand: string;
          color: string | null;
          counterparty_id: string | null;
          created_at: string;
          id: string;
          is_active: boolean;
          model: string | null;
          notes: string | null;
          odometer_last: number | null;
          odometer_updated_at: string | null;
          reg_number: string;
          updated_at: string;
          vin: string | null;
          year: number | null;
        };
        Insert: {
          brand: string;
          color?: string | null;
          counterparty_id?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          model?: string | null;
          notes?: string | null;
          odometer_last?: number | null;
          odometer_updated_at?: string | null;
          reg_number: string;
          updated_at?: string;
          vin?: string | null;
          year?: number | null;
        };
        Update: {
          brand?: string;
          color?: string | null;
          counterparty_id?: string | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          model?: string | null;
          notes?: string | null;
          odometer_last?: number | null;
          odometer_updated_at?: string | null;
          reg_number?: string;
          updated_at?: string;
          vin?: string | null;
          year?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'client_vehicles_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
        ];
      };
      counterparties: {
        Row: {
          client_role: 'owner' | 'forwarder';
          created_at: string | null;
          credit_limit: number | null;
          email: string | null;
          id: string;
          is_active: boolean | null;
          is_delivery_zone_client: boolean;
          is_legal_entity: boolean;
          is_regular: boolean;
          min_delivery_base: number | null;
          name: string;
          notes: string | null;
          payable_amount: number;
          phone: string | null;
          type: Database['public']['Enums']['counterparty_type'];
          updated_at: string | null;
          inn: string | null;
          kpp: string | null;
          ogrn: string | null;
          legal_address: string | null;
          actual_address: string | null;
          contact_person: string | null;
          ati_code: string | null;
          bank_name: string | null;
          bik: string | null;
          bank_account: string | null;
          corr_account: string | null;
          is_quick_pinned: boolean;
          organization_id: string;
          quick_pin_order: number;
        };
        Insert: {
          client_role?: 'owner' | 'forwarder';
          created_at?: string | null;
          credit_limit?: number | null;
          email?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_delivery_zone_client?: boolean;
          is_legal_entity?: boolean;
          is_quick_pinned?: boolean;
          is_regular?: boolean;
          min_delivery_base?: number | null;
          name: string;
          notes?: string | null;
          organization_id?: string;
          payable_amount?: number;
          phone?: string | null;
          quick_pin_order?: number;
          type?: Database['public']['Enums']['counterparty_type'];
          updated_at?: string | null;
          inn?: string | null;
          kpp?: string | null;
          ogrn?: string | null;
          legal_address?: string | null;
          actual_address?: string | null;
          contact_person?: string | null;
          ati_code?: string | null;
          bank_name?: string | null;
          bik?: string | null;
          bank_account?: string | null;
          corr_account?: string | null;
        };
        Update: {
          client_role?: 'owner' | 'forwarder';
          created_at?: string | null;
          credit_limit?: number | null;
          email?: string | null;
          id?: string;
          is_active?: boolean | null;
          is_delivery_zone_client?: boolean;
          is_legal_entity?: boolean;
          is_quick_pinned?: boolean;
          is_regular?: boolean;
          min_delivery_base?: number | null;
          name?: string;
          notes?: string | null;
          organization_id?: string;
          payable_amount?: number;
          phone?: string | null;
          quick_pin_order?: number;
          type?: Database['public']['Enums']['counterparty_type'];
          updated_at?: string | null;
          inn?: string | null;
          kpp?: string | null;
          ogrn?: string | null;
          legal_address?: string | null;
          actual_address?: string | null;
          contact_person?: string | null;
          ati_code?: string | null;
          bank_name?: string | null;
          bik?: string | null;
          bank_account?: string | null;
          corr_account?: string | null;
        };
        Relationships: [];
      };
      counterparty_prepayments: {
        Row: {
          amount: number;
          bank_transaction_id: string | null;
          cancelled_reason: string | null;
          counterparty_id: string;
          created_at: string;
          created_by: string | null;
          document_ref: string | null;
          id: string;
          idempotency_key: string;
          legal_entity_id: string | null;
          lifecycle_status: Database['public']['Enums']['lifecycle_status'];
          notes: string | null;
          organization_id: string;
          received_date: string;
          updated_at: string;
        };
        Insert: {
          amount: number;
          bank_transaction_id?: string | null;
          cancelled_reason?: string | null;
          counterparty_id: string;
          created_at?: string;
          created_by?: string | null;
          document_ref?: string | null;
          id?: string;
          idempotency_key: string;
          legal_entity_id?: string | null;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          notes?: string | null;
          organization_id: string;
          received_date: string;
          updated_at?: string;
        };
        Update: {
          amount?: number;
          bank_transaction_id?: string | null;
          cancelled_reason?: string | null;
          counterparty_id?: string;
          created_at?: string;
          created_by?: string | null;
          document_ref?: string | null;
          id?: string;
          idempotency_key?: string;
          legal_entity_id?: string | null;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          notes?: string | null;
          organization_id?: string;
          received_date?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'counterparty_prepayments_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'counterparty_prepayments_legal_entity_id_fkey';
            columns: ['legal_entity_id'];
            isOneToOne: false;
            referencedRelation: 'legal_entities';
            referencedColumns: ['id'];
          },
        ];
      };
      counterparty_service_presets: {
        Row: {
          counterparty_id: string;
          created_at: string;
          default_price: number;
          id: string;
          is_active: boolean;
          organization_id: string;
          service_title: string;
          sort_order: number;
          unit: string;
          updated_at: string;
        };
        Insert: {
          counterparty_id: string;
          created_at?: string;
          default_price?: number;
          id?: string;
          is_active?: boolean;
          organization_id: string;
          service_title: string;
          sort_order?: number;
          unit?: string;
          updated_at?: string;
        };
        Update: {
          counterparty_id?: string;
          created_at?: string;
          default_price?: number;
          id?: string;
          is_active?: boolean;
          organization_id?: string;
          service_title?: string;
          sort_order?: number;
          unit?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'counterparty_service_presets_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
        ];
      };
      service_acts: {
        Row: {
          act_date: string;
          act_number: string;
          cancelled_reason: string | null;
          counterparty_id: string;
          created_at: string;
          created_by: string | null;
          id: string;
          idempotency_key: string;
          legal_entity_id: string | null;
          lifecycle_status: Database['public']['Enums']['lifecycle_status'];
          manual_receivable_id: string | null;
          notes: string | null;
          organization_id: string;
          quantity: number;
          service_title: string;
          total_amount: number;
          trip_order_id: string | null;
          unit: string;
          unit_price: number;
          updated_at: string;
          vat_label: string;
        };
        Insert: {
          act_date: string;
          act_number: string;
          cancelled_reason?: string | null;
          counterparty_id: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          idempotency_key: string;
          legal_entity_id?: string | null;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          manual_receivable_id?: string | null;
          notes?: string | null;
          organization_id: string;
          quantity?: number;
          service_title: string;
          total_amount: number;
          trip_order_id?: string | null;
          unit?: string;
          unit_price: number;
          updated_at?: string;
          vat_label?: string;
        };
        Update: {
          act_date?: string;
          act_number?: string;
          cancelled_reason?: string | null;
          counterparty_id?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          idempotency_key?: string;
          legal_entity_id?: string | null;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          manual_receivable_id?: string | null;
          notes?: string | null;
          organization_id?: string;
          quantity?: number;
          service_title?: string;
          total_amount?: number;
          trip_order_id?: string | null;
          unit?: string;
          unit_price?: number;
          updated_at?: string;
          vat_label?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'service_acts_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_acts_legal_entity_id_fkey';
            columns: ['legal_entity_id'];
            isOneToOne: false;
            referencedRelation: 'legal_entities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_acts_trip_order_id_fkey';
            columns: ['trip_order_id'];
            isOneToOne: false;
            referencedRelation: 'trip_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_acts_manual_receivable_id_fkey';
            columns: ['manual_receivable_id'];
            isOneToOne: false;
            referencedRelation: 'manual_receivables';
            referencedColumns: ['id'];
          },
        ];
      };
      defect_log: {
        Row: {
          asset_id: string;
          created_at: string | null;
          description: string;
          dismissed_reason: string | null;
          fixed_at: string | null;
          fixed_in_service_order_id: string | null;
          found_by: string;
          found_in_service_order_id: string | null;
          id: string;
          photo_urls: string[] | null;
          status: Database['public']['Enums']['defect_status'];
          unit: string;
          urgency: Database['public']['Enums']['defect_urgency'];
        };
        Insert: {
          asset_id: string;
          created_at?: string | null;
          description: string;
          dismissed_reason?: string | null;
          fixed_at?: string | null;
          fixed_in_service_order_id?: string | null;
          found_by: string;
          found_in_service_order_id?: string | null;
          id?: string;
          photo_urls?: string[] | null;
          status?: Database['public']['Enums']['defect_status'];
          unit: string;
          urgency?: Database['public']['Enums']['defect_urgency'];
        };
        Update: {
          asset_id?: string;
          created_at?: string | null;
          description?: string;
          dismissed_reason?: string | null;
          fixed_at?: string | null;
          fixed_in_service_order_id?: string | null;
          found_by?: string;
          found_in_service_order_id?: string | null;
          id?: string;
          photo_urls?: string[] | null;
          status?: Database['public']['Enums']['defect_status'];
          unit?: string;
          urgency?: Database['public']['Enums']['defect_urgency'];
        };
        Relationships: [
          {
            foreignKeyName: 'defect_log_asset_id_fkey';
            columns: ['asset_id'];
            isOneToOne: false;
            referencedRelation: 'assets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'defect_log_fixed_in_service_order_id_fkey';
            columns: ['fixed_in_service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'defect_log_found_by_fkey';
            columns: ['found_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'defect_log_found_in_service_order_id_fkey';
            columns: ['found_in_service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
        ];
      };
      driver_documents: {
        Row: {
          created_at: string | null;
          created_by: string | null;
          driver_id: string;
          file_name: string;
          file_path: string;
          file_size_bytes: number | null;
          file_type: string;
          id: string;
          is_pass_package: boolean;
          mime_type: string | null;
          organization_id: string;
        };
        Insert: {
          created_at?: string | null;
          created_by?: string | null;
          driver_id: string;
          file_name: string;
          file_path: string;
          file_size_bytes?: number | null;
          file_type: string;
          id?: string;
          is_pass_package?: boolean;
          mime_type?: string | null;
          organization_id: string;
        };
        Update: {
          created_at?: string | null;
          created_by?: string | null;
          driver_id?: string;
          file_name?: string;
          file_path?: string;
          file_size_bytes?: number | null;
          file_type?: string;
          id?: string;
          is_pass_package?: boolean;
          mime_type?: string | null;
          organization_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'driver_documents_driver_id_fkey';
            columns: ['driver_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      asset_documents: {
        Row: {
          asset_id: string;
          created_at: string;
          created_by: string | null;
          file_name: string;
          file_path: string;
          file_size_bytes: number | null;
          file_type: string;
          id: string;
          is_pass_package: boolean;
          mime_type: string | null;
          organization_id: string;
        };
        Insert: {
          asset_id: string;
          created_at?: string;
          created_by?: string | null;
          file_name: string;
          file_path: string;
          file_size_bytes?: number | null;
          file_type: string;
          id?: string;
          is_pass_package?: boolean;
          mime_type?: string | null;
          organization_id: string;
        };
        Update: {
          asset_id?: string;
          created_at?: string;
          created_by?: string | null;
          file_name?: string;
          file_path?: string;
          file_size_bytes?: number | null;
          file_type?: string;
          id?: string;
          is_pass_package?: boolean;
          mime_type?: string | null;
          organization_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'asset_documents_asset_id_fkey';
            columns: ['asset_id'];
            isOneToOne: false;
            referencedRelation: 'assets';
            referencedColumns: ['id'];
          },
        ];
      };
      document_sends: {
        Row: {
          asset_id: string | null;
          attachments_count: number;
          counterparty_id: string | null;
          created_at: string;
          document_ids: Json;
          driver_id: string | null;
          external_message_id: string | null;
          id: string;
          organization_id: string;
          provider: string;
          recipient_email: string;
          sent_by: string | null;
          subject: string | null;
          total_size_bytes: number;
        };
        Insert: {
          asset_id?: string | null;
          attachments_count?: number;
          counterparty_id?: string | null;
          created_at?: string;
          document_ids?: Json;
          driver_id?: string | null;
          external_message_id?: string | null;
          id?: string;
          organization_id: string;
          provider?: string;
          recipient_email: string;
          sent_by?: string | null;
          subject?: string | null;
          total_size_bytes?: number;
        };
        Update: {
          asset_id?: string | null;
          attachments_count?: number;
          counterparty_id?: string | null;
          created_at?: string;
          document_ids?: Json;
          driver_id?: string | null;
          external_message_id?: string | null;
          id?: string;
          organization_id?: string;
          provider?: string;
          recipient_email?: string;
          sent_by?: string | null;
          subject?: string | null;
          total_size_bytes?: number;
        };
        Relationships: [];
      };
      fault_catalog: {
        Row: {
          category: string;
          created_at: string | null;
          id: string;
          is_active: boolean | null;
          name: string;
        };
        Insert: {
          category: string;
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          name: string;
        };
        Update: {
          category?: string;
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          name?: string;
        };
        Relationships: [];
      };
      legal_entities: {
        Row: {
          bank_account: string | null;
          bank_name: string | null;
          bik: string | null;
          corr_account: string | null;
          created_at: string | null;
          edo_id: string | null;
          id: string;
          inn: string | null;
          is_active: boolean | null;
          kpp: string | null;
          legal_address: string | null;
          name: string;
          ogrn: string | null;
          organization_id: string;
          tax_regime: string | null;
          type: string;
          updated_at: string | null;
        };
        Insert: {
          bank_account?: string | null;
          bank_name?: string | null;
          bik?: string | null;
          corr_account?: string | null;
          created_at?: string | null;
          edo_id?: string | null;
          id?: string;
          inn?: string | null;
          is_active?: boolean | null;
          kpp?: string | null;
          legal_address?: string | null;
          name: string;
          ogrn?: string | null;
          organization_id?: string;
          tax_regime?: string | null;
          type: string;
          updated_at?: string | null;
        };
        Update: {
          bank_account?: string | null;
          bank_name?: string | null;
          bik?: string | null;
          corr_account?: string | null;
          created_at?: string | null;
          edo_id?: string | null;
          id?: string;
          inn?: string | null;
          is_active?: boolean | null;
          kpp?: string | null;
          legal_address?: string | null;
          name?: string;
          ogrn?: string | null;
          organization_id?: string;
          tax_regime?: string | null;
          type?: string;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      loans: {
        Row: {
          annual_rate: number | null;
          created_at: string;
          ends_at: string | null;
          id: string;
          is_active: boolean;
          lender_name: string;
          loan_type: string;
          monthly_payment: number | null;
          next_payment_date: string | null;
          notes: string | null;
          original_amount: number;
          purpose: string | null;
          remaining_amount: number;
          started_at: string;
          updated_at: string;
        };
        Insert: {
          annual_rate?: number | null;
          created_at?: string;
          ends_at?: string | null;
          id?: string;
          is_active?: boolean;
          lender_name: string;
          loan_type: string;
          monthly_payment?: number | null;
          next_payment_date?: string | null;
          notes?: string | null;
          original_amount: number;
          purpose?: string | null;
          remaining_amount: number;
          started_at: string;
          updated_at?: string;
        };
        Update: {
          annual_rate?: number | null;
          created_at?: string;
          ends_at?: string | null;
          id?: string;
          is_active?: boolean;
          lender_name?: string;
          loan_type?: string;
          monthly_payment?: number | null;
          next_payment_date?: string | null;
          notes?: string | null;
          original_amount?: number;
          purpose?: string | null;
          remaining_amount?: number;
          started_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      maintenance_items: {
        Row: {
          alert_status: string;
          asset_id: string;
          created_at: string | null;
          id: string;
          interval_km: number | null;
          interval_months: number | null;
          last_done_at: string | null;
          last_done_km: number | null;
          last_service_order_id: string | null;
          maintenance_regulation_id: string | null;
          next_due_at: string | null;
          next_due_km: number | null;
          updated_at: string | null;
          work_name: string;
        };
        Insert: {
          alert_status?: string;
          asset_id: string;
          created_at?: string | null;
          id?: string;
          interval_km?: number | null;
          interval_months?: number | null;
          last_done_at?: string | null;
          last_done_km?: number | null;
          last_service_order_id?: string | null;
          maintenance_regulation_id?: string | null;
          next_due_at?: string | null;
          next_due_km?: number | null;
          updated_at?: string | null;
          work_name: string;
        };
        Update: {
          alert_status?: string;
          asset_id?: string;
          created_at?: string | null;
          id?: string;
          interval_km?: number | null;
          interval_months?: number | null;
          last_done_at?: string | null;
          last_done_km?: number | null;
          last_service_order_id?: string | null;
          maintenance_regulation_id?: string | null;
          next_due_at?: string | null;
          next_due_km?: number | null;
          updated_at?: string | null;
          work_name?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'maintenance_items_asset_id_fkey';
            columns: ['asset_id'];
            isOneToOne: false;
            referencedRelation: 'assets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'maintenance_items_last_service_order_id_fkey';
            columns: ['last_service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'maintenance_items_maintenance_regulation_id_fkey';
            columns: ['maintenance_regulation_id'];
            isOneToOne: false;
            referencedRelation: 'maintenance_regulations';
            referencedColumns: ['id'];
          },
        ];
      };
      maintenance_regulations: {
        Row: {
          asset_type_id: string;
          created_at: string | null;
          id: string;
          interval_km: number | null;
          interval_months: number | null;
          is_active: boolean | null;
          notes: string | null;
          work_name: string;
        };
        Insert: {
          asset_type_id: string;
          created_at?: string | null;
          id?: string;
          interval_km?: number | null;
          interval_months?: number | null;
          is_active?: boolean | null;
          notes?: string | null;
          work_name: string;
        };
        Update: {
          asset_type_id?: string;
          created_at?: string | null;
          id?: string;
          interval_km?: number | null;
          interval_months?: number | null;
          is_active?: boolean | null;
          notes?: string | null;
          work_name?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'maintenance_regulations_asset_type_id_fkey';
            columns: ['asset_type_id'];
            isOneToOne: false;
            referencedRelation: 'asset_types';
            referencedColumns: ['id'];
          },
        ];
      };
      manual_receivables: {
        Row: {
          amount: number;
          counterparty_id: string;
          created_at: string;
          created_by: string | null;
          date: string;
          description: string | null;
          id: string;
          settled: boolean;
          settled_at: string | null;
        };
        Insert: {
          amount: number;
          counterparty_id: string;
          created_at?: string;
          created_by?: string | null;
          date: string;
          description?: string | null;
          id?: string;
          settled?: boolean;
          settled_at?: string | null;
        };
        Update: {
          amount?: number;
          counterparty_id?: string;
          created_at?: string;
          created_by?: string | null;
          date?: string;
          description?: string | null;
          id?: string;
          settled?: boolean;
          settled_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'manual_receivables_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'manual_receivables_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      loading_points_directory: {
        Row: {
          contact_fio: string | null;
          contact_phone: string | null;
          contact_position: string | null;
          created_at: string | null;
          gar_guid: string | null;
          id: string;
          inn: string | null;
          kpp: string | null;
          name: string;
          notes: string | null;
          ogrn: string | null;
          organization_id: string;
          structured_address: Json;
          updated_at: string | null;
        };
        Insert: {
          contact_fio?: string | null;
          contact_phone?: string | null;
          contact_position?: string | null;
          created_at?: string | null;
          gar_guid?: string | null;
          id?: string;
          inn?: string | null;
          kpp?: string | null;
          name: string;
          notes?: string | null;
          ogrn?: string | null;
          organization_id: string;
          structured_address?: Json;
          updated_at?: string | null;
        };
        Update: {
          contact_fio?: string | null;
          contact_phone?: string | null;
          contact_position?: string | null;
          created_at?: string | null;
          gar_guid?: string | null;
          id?: string;
          inn?: string | null;
          kpp?: string | null;
          name?: string;
          notes?: string | null;
          ogrn?: string | null;
          organization_id?: string;
          structured_address?: Json;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      order_presets: {
        Row: {
          carrier_settings: Json;
          client_counterparty_id: string | null;
          created_at: string | null;
          default_loading_point_id: string | null;
          emchd_signer: Json;
          forwarder_counterparty_id: string | null;
          id: string;
          is_active: boolean | null;
          organization_id: string;
          title: string;
          updated_at: string | null;
        };
        Insert: {
          carrier_settings?: Json;
          client_counterparty_id?: string | null;
          created_at?: string | null;
          default_loading_point_id?: string | null;
          emchd_signer?: Json;
          forwarder_counterparty_id?: string | null;
          id?: string;
          is_active?: boolean | null;
          organization_id: string;
          title: string;
          updated_at?: string | null;
        };
        Update: {
          carrier_settings?: Json;
          client_counterparty_id?: string | null;
          created_at?: string | null;
          default_loading_point_id?: string | null;
          emchd_signer?: Json;
          forwarder_counterparty_id?: string | null;
          id?: string;
          is_active?: boolean | null;
          organization_id?: string;
          title?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'order_presets_client_counterparty_id_fkey';
            columns: ['client_counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_presets_forwarder_counterparty_id_fkey';
            columns: ['forwarder_counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'order_presets_default_loading_point_id_fkey';
            columns: ['default_loading_point_id'];
            isOneToOne: false;
            referencedRelation: 'loading_points_directory';
            referencedColumns: ['id'];
          },
        ];
      };
      orders: {
        Row: {
          active_trip_id: string | null;
          actual_loading_arrival_at: string | null;
          actual_loading_departure_at: string | null;
          assigned_driver_id: string | null;
          assigned_vehicle_id: string | null;
          auto_start_on_planned_at: boolean;
          base_doc_date: string | null;
          base_doc_name: string | null;
          base_doc_number: string | null;
          cancelled_reason: string | null;
          cargo_condition: string | null;
          cargo_declared_value: number | null;
          cargo_name: string;
          client_id: string | null;
          consignee_id: string | null;
          created_at: string | null;
          dimensions_text: string | null;
          forwarder_id: string | null;
          id: string;
          idempotency_key: string | null;
          internal_order_number: string | null;
          loading_address_json: Json;
          loading_contact_fio: string | null;
          loading_contact_phone: string | null;
          loading_contact_position: string | null;
          loading_org_inn: string | null;
          loading_org_kpp: string | null;
          loading_org_name: string | null;
          loading_point_id: string | null;
          order_number: number;
          organization_id: string;
          package_code: string | null;
          packaging_type: string | null;
          payment_terms: string | null;
          places_count: number | null;
          planned_delivery_at: string | null;
          planned_loading_at: string | null;
          preset_id: string | null;
          prevent_salda_auto_finish: boolean | null;
          price_without_vat: number | null;
          raw_parser_payload: Json | null;
          routes_json: Json | null;
          salda_transit_count: number | null;
          shipper_id: string | null;
          source_type: string;
          status: string;
          unloading_address_json: Json;
          updated_at: string | null;
          vat_rate: string | null;
          waybill_number: string | null;
          weight_gross_kg: number | null;
          weight_net_kg: number | null;
        };
        Insert: {
          active_trip_id?: string | null;
          actual_loading_arrival_at?: string | null;
          actual_loading_departure_at?: string | null;
          assigned_driver_id?: string | null;
          assigned_vehicle_id?: string | null;
          auto_start_on_planned_at?: boolean;
          base_doc_date?: string | null;
          base_doc_name?: string | null;
          base_doc_number?: string | null;
          cancelled_reason?: string | null;
          cargo_condition?: string | null;
          cargo_declared_value?: number | null;
          cargo_name?: string;
          client_id?: string | null;
          consignee_id?: string | null;
          created_at?: string | null;
          dimensions_text?: string | null;
          forwarder_id?: string | null;
          id?: string;
          idempotency_key?: string | null;
          internal_order_number?: string | null;
          loading_address_json?: Json;
          loading_contact_fio?: string | null;
          loading_contact_phone?: string | null;
          loading_contact_position?: string | null;
          loading_org_inn?: string | null;
          loading_org_kpp?: string | null;
          loading_org_name?: string | null;
          loading_point_id?: string | null;
          order_number?: number;
          organization_id: string;
          package_code?: string | null;
          packaging_type?: string | null;
          payment_terms?: string | null;
          places_count?: number | null;
          planned_delivery_at?: string | null;
          planned_loading_at?: string | null;
          preset_id?: string | null;
          prevent_salda_auto_finish?: boolean | null;
          price_without_vat?: number | null;
          raw_parser_payload?: Json | null;
          routes_json?: Json | null;
          salda_transit_count?: number | null;
          shipper_id?: string | null;
          source_type?: string;
          status?: string;
          unloading_address_json?: Json;
          updated_at?: string | null;
          vat_rate?: string | null;
          waybill_number?: string | null;
          weight_gross_kg?: number | null;
          weight_net_kg?: number | null;
        };
        Update: {
          active_trip_id?: string | null;
          actual_loading_arrival_at?: string | null;
          actual_loading_departure_at?: string | null;
          assigned_driver_id?: string | null;
          assigned_vehicle_id?: string | null;
          auto_start_on_planned_at?: boolean;
          base_doc_date?: string | null;
          base_doc_name?: string | null;
          base_doc_number?: string | null;
          cancelled_reason?: string | null;
          cargo_condition?: string | null;
          cargo_declared_value?: number | null;
          cargo_name?: string;
          client_id?: string | null;
          consignee_id?: string | null;
          created_at?: string | null;
          dimensions_text?: string | null;
          forwarder_id?: string | null;
          id?: string;
          idempotency_key?: string | null;
          internal_order_number?: string | null;
          loading_address_json?: Json;
          loading_contact_fio?: string | null;
          loading_contact_phone?: string | null;
          loading_contact_position?: string | null;
          loading_org_inn?: string | null;
          loading_org_kpp?: string | null;
          loading_org_name?: string | null;
          loading_point_id?: string | null;
          order_number?: number;
          organization_id?: string;
          package_code?: string | null;
          packaging_type?: string | null;
          payment_terms?: string | null;
          places_count?: number | null;
          planned_delivery_at?: string | null;
          planned_loading_at?: string | null;
          preset_id?: string | null;
          prevent_salda_auto_finish?: boolean | null;
          price_without_vat?: number | null;
          raw_parser_payload?: Json | null;
          routes_json?: Json | null;
          salda_transit_count?: number | null;
          shipper_id?: string | null;
          source_type?: string;
          status?: string;
          unloading_address_json?: Json;
          updated_at?: string | null;
          vat_rate?: string | null;
          waybill_number?: string | null;
          weight_gross_kg?: number | null;
          weight_net_kg?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'orders_client_id_fkey';
            columns: ['client_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_forwarder_id_fkey';
            columns: ['forwarder_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_shipper_id_fkey';
            columns: ['shipper_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_consignee_id_fkey';
            columns: ['consignee_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_assigned_vehicle_id_fkey';
            columns: ['assigned_vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'assets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_assigned_driver_id_fkey';
            columns: ['assigned_driver_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_active_trip_id_fkey';
            columns: ['active_trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_preset_id_fkey';
            columns: ['preset_id'];
            isOneToOne: false;
            referencedRelation: 'order_presets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'orders_loading_point_id_fkey';
            columns: ['loading_point_id'];
            isOneToOne: false;
            referencedRelation: 'loading_points_directory';
            referencedColumns: ['id'];
          },
        ];
      };
      part_movements: {
        Row: {
          counterparty_id: string | null;
          created_at: string | null;
          created_by: string;
          direction: string;
          id: string;
          notes: string | null;
          part_id: string;
          quantity: number;
          service_order_id: string | null;
          transaction_id: string | null;
          unit_price: number | null;
        };
        Insert: {
          counterparty_id?: string | null;
          created_at?: string | null;
          created_by: string;
          direction: string;
          id?: string;
          notes?: string | null;
          part_id: string;
          quantity: number;
          service_order_id?: string | null;
          transaction_id?: string | null;
          unit_price?: number | null;
        };
        Update: {
          counterparty_id?: string | null;
          created_at?: string | null;
          created_by?: string;
          direction?: string;
          id?: string;
          notes?: string | null;
          part_id?: string;
          quantity?: number;
          service_order_id?: string | null;
          transaction_id?: string | null;
          unit_price?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: 'part_movements_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'part_movements_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'part_movements_part_id_fkey';
            columns: ['part_id'];
            isOneToOne: false;
            referencedRelation: 'parts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'part_movements_service_order_id_fkey';
            columns: ['service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'part_movements_transaction_id_fkey';
            columns: ['transaction_id'];
            isOneToOne: false;
            referencedRelation: 'transactions';
            referencedColumns: ['id'];
          },
        ];
      };
      parts: {
        Row: {
          article: string | null;
          category: string;
          client_price: number;
          compatible_asset_type_ids: string[] | null;
          created_at: string | null;
          id: string;
          is_active: boolean | null;
          min_stock: number | null;
          name: string;
          purchase_price: number;
          unit: string;
          updated_at: string | null;
        };
        Insert: {
          article?: string | null;
          category: string;
          client_price?: number;
          compatible_asset_type_ids?: string[] | null;
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          min_stock?: number | null;
          name: string;
          purchase_price?: number;
          unit?: string;
          updated_at?: string | null;
        };
        Update: {
          article?: string | null;
          category?: string;
          client_price?: number;
          compatible_asset_type_ids?: string[] | null;
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          min_stock?: number | null;
          name?: string;
          purchase_price?: number;
          unit?: string;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      payroll_periods: {
        Row: {
          approved_at: string | null;
          approved_by: string | null;
          created_at: string | null;
          id: string;
          period_end: string;
          period_start: string;
          status: string;
          total_earned: number;
          total_paid: number;
          updated_at: string | null;
          user_id: string;
        };
        Insert: {
          approved_at?: string | null;
          approved_by?: string | null;
          created_at?: string | null;
          id?: string;
          period_end: string;
          period_start: string;
          status?: string;
          total_earned?: number;
          total_paid?: number;
          updated_at?: string | null;
          user_id: string;
        };
        Update: {
          approved_at?: string | null;
          approved_by?: string | null;
          created_at?: string | null;
          id?: string;
          period_end?: string;
          period_start?: string;
          status?: string;
          total_earned?: number;
          total_paid?: number;
          updated_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'payroll_periods_approved_by_fkey';
            columns: ['approved_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'payroll_periods_user_id_fkey';
            columns: ['user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      payroll_rules: {
        Row: {
          asset_type_id: string | null;
          created_at: string | null;
          description: string | null;
          id: string;
          is_active: boolean | null;
          name: string;
          role: Database['public']['Enums']['user_role'];
          rule_type: string;
          trip_type: Database['public']['Enums']['trip_type'] | null;
          updated_at: string | null;
          value: number;
        };
        Insert: {
          asset_type_id?: string | null;
          created_at?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean | null;
          name: string;
          role: Database['public']['Enums']['user_role'];
          rule_type: string;
          trip_type?: Database['public']['Enums']['trip_type'] | null;
          updated_at?: string | null;
          value: number;
        };
        Update: {
          asset_type_id?: string | null;
          created_at?: string | null;
          description?: string | null;
          id?: string;
          is_active?: boolean | null;
          name?: string;
          role?: Database['public']['Enums']['user_role'];
          rule_type?: string;
          trip_type?: Database['public']['Enums']['trip_type'] | null;
          updated_at?: string | null;
          value?: number;
        };
        Relationships: [
          {
            foreignKeyName: 'payroll_rules_asset_type_id_fkey';
            columns: ['asset_type_id'];
            isOneToOne: false;
            referencedRelation: 'asset_types';
            referencedColumns: ['id'];
          },
        ];
      };
      purchase_requests: {
        Row: {
          approved_by: string | null;
          created_at: string | null;
          custom_part_name: string | null;
          id: string;
          notes: string | null;
          part_id: string | null;
          quantity: number;
          requested_by: string;
          service_order_id: string | null;
          status: string;
          updated_at: string | null;
        };
        Insert: {
          approved_by?: string | null;
          created_at?: string | null;
          custom_part_name?: string | null;
          id?: string;
          notes?: string | null;
          part_id?: string | null;
          quantity: number;
          requested_by: string;
          service_order_id?: string | null;
          status?: string;
          updated_at?: string | null;
        };
        Update: {
          approved_by?: string | null;
          created_at?: string | null;
          custom_part_name?: string | null;
          id?: string;
          notes?: string | null;
          part_id?: string | null;
          quantity?: number;
          requested_by?: string;
          service_order_id?: string | null;
          status?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'purchase_requests_approved_by_fkey';
            columns: ['approved_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'purchase_requests_part_id_fkey';
            columns: ['part_id'];
            isOneToOne: false;
            referencedRelation: 'parts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'purchase_requests_requested_by_fkey';
            columns: ['requested_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'purchase_requests_service_order_id_fkey';
            columns: ['service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
        ];
      };
      receivable_follow_ups: {
        Row: {
          counterparty_id: string;
          id: string;
          last_contact_at: string | null;
          next_contact_at: string | null;
          notes: string | null;
          promise_date: string | null;
          status: string;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          counterparty_id: string;
          id?: string;
          last_contact_at?: string | null;
          next_contact_at?: string | null;
          notes?: string | null;
          promise_date?: string | null;
          status?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          counterparty_id?: string;
          id?: string;
          last_contact_at?: string | null;
          next_contact_at?: string | null;
          notes?: string | null;
          promise_date?: string | null;
          status?: string;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'receivable_follow_ups_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: true;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'receivable_follow_ups_updated_by_fkey';
            columns: ['updated_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      repair_requests: {
        Row: {
          admin_note: string | null;
          asset_id: string;
          created_at: string | null;
          custom_description: string | null;
          driver_id: string;
          fault_catalog_id: string | null;
          id: string;
          idempotency_key: string;
          reviewed_at: string | null;
          reviewed_by: string | null;
          service_json: Json | null;
          service_order_id: string | null;
          status: string;
          updated_at: string | null;
        };
        Insert: {
          admin_note?: string | null;
          asset_id: string;
          created_at?: string | null;
          custom_description?: string | null;
          driver_id: string;
          fault_catalog_id?: string | null;
          id?: string;
          idempotency_key: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          service_json?: Json | null;
          service_order_id?: string | null;
          status?: string;
          updated_at?: string | null;
        };
        Update: {
          admin_note?: string | null;
          asset_id?: string;
          created_at?: string | null;
          custom_description?: string | null;
          driver_id?: string;
          fault_catalog_id?: string | null;
          id?: string;
          idempotency_key?: string;
          reviewed_at?: string | null;
          reviewed_by?: string | null;
          service_json?: Json | null;
          service_order_id?: string | null;
          status?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'fk_repair_requests_fault_catalog';
            columns: ['fault_catalog_id'];
            isOneToOne: false;
            referencedRelation: 'fault_catalog';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'repair_requests_asset_id_fkey';
            columns: ['asset_id'];
            isOneToOne: false;
            referencedRelation: 'assets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'repair_requests_driver_id_fkey';
            columns: ['driver_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'repair_requests_reviewed_by_fkey';
            columns: ['reviewed_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'repair_requests_service_order_id_fkey';
            columns: ['service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
        ];
      };
      service_order_parts: {
        Row: {
          client_price: number;
          created_at: string | null;
          custom_part_name: string | null;
          id: string;
          part_id: string | null;
          part_movement_id: string | null;
          quantity: number;
          service_order_id: string;
          service_order_work_id: string | null;
          status: string;
          unit: string | null;
          unit_price: number;
          updated_at: string | null;
        };
        Insert: {
          client_price: number;
          created_at?: string | null;
          custom_part_name?: string | null;
          id?: string;
          part_id?: string | null;
          part_movement_id?: string | null;
          quantity: number;
          service_order_id: string;
          service_order_work_id?: string | null;
          status?: string;
          unit?: string | null;
          unit_price: number;
          updated_at?: string | null;
        };
        Update: {
          client_price?: number;
          created_at?: string | null;
          custom_part_name?: string | null;
          id?: string;
          part_id?: string | null;
          part_movement_id?: string | null;
          quantity?: number;
          service_order_id?: string;
          service_order_work_id?: string | null;
          status?: string;
          unit?: string | null;
          unit_price?: number;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'service_order_parts_part_id_fkey';
            columns: ['part_id'];
            isOneToOne: false;
            referencedRelation: 'parts';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_order_parts_part_movement_id_fkey';
            columns: ['part_movement_id'];
            isOneToOne: false;
            referencedRelation: 'part_movements';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_order_parts_service_order_id_fkey';
            columns: ['service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_order_parts_service_order_work_id_fkey';
            columns: ['service_order_work_id'];
            isOneToOne: false;
            referencedRelation: 'service_order_works';
            referencedColumns: ['id'];
          },
        ];
      };
      service_order_works: {
        Row: {
          actual_minutes: number | null;
          created_at: string | null;
          custom_work_description: string | null;
          custom_work_name: string | null;
          extra_work_approved_at: string | null;
          extra_work_approved_by: string | null;
          extra_work_mechanic_note: string | null;
          extra_work_status: string | null;
          id: string;
          manual_entry: boolean | null;
          mechanic_id: string | null;
          norm_minutes: number;
          notes: string | null;
          price_client: number;
          quantity: number;
          requires_admin_review: boolean | null;
          salary_paid: boolean;
          second_mechanic_id: string | null;
          service_order_id: string;
          status: string;
          updated_at: string | null;
          work_catalog_id: string | null;
          work_description: string | null;
        };
        Insert: {
          actual_minutes?: number | null;
          created_at?: string | null;
          custom_work_description?: string | null;
          custom_work_name?: string | null;
          extra_work_approved_at?: string | null;
          extra_work_approved_by?: string | null;
          extra_work_mechanic_note?: string | null;
          extra_work_status?: string | null;
          id?: string;
          manual_entry?: boolean | null;
          mechanic_id?: string | null;
          norm_minutes: number;
          notes?: string | null;
          price_client?: number;
          quantity?: number;
          requires_admin_review?: boolean | null;
          salary_paid?: boolean;
          second_mechanic_id?: string | null;
          service_order_id: string;
          status?: string;
          updated_at?: string | null;
          work_catalog_id?: string | null;
          work_description?: string | null;
        };
        Update: {
          actual_minutes?: number | null;
          created_at?: string | null;
          custom_work_description?: string | null;
          custom_work_name?: string | null;
          extra_work_approved_at?: string | null;
          extra_work_approved_by?: string | null;
          extra_work_mechanic_note?: string | null;
          extra_work_status?: string | null;
          id?: string;
          manual_entry?: boolean | null;
          mechanic_id?: string | null;
          norm_minutes?: number;
          notes?: string | null;
          price_client?: number;
          quantity?: number;
          requires_admin_review?: boolean | null;
          salary_paid?: boolean;
          second_mechanic_id?: string | null;
          service_order_id?: string;
          status?: string;
          updated_at?: string | null;
          work_catalog_id?: string | null;
          work_description?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'service_order_works_extra_work_approved_by_fkey';
            columns: ['extra_work_approved_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_order_works_mechanic_id_fkey';
            columns: ['mechanic_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_order_works_second_mechanic_id_fkey';
            columns: ['second_mechanic_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_order_works_service_order_id_fkey';
            columns: ['service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_order_works_work_catalog_id_fkey';
            columns: ['work_catalog_id'];
            isOneToOne: false;
            referencedRelation: 'work_catalog';
            referencedColumns: ['id'];
          },
        ];
      };
      service_orders: {
        Row: {
          admin_note: string | null;
          ai_generated_text: string | null;
          approved_at: string | null;
          approved_by: string | null;
          asset_id: string | null;
          assigned_mechanic_id: string | null;
          cancelled_reason: string | null;
          client_name: string | null;
          client_phone: string | null;
          client_vehicle_brand: string | null;
          client_vehicle_id: string | null;
          client_vehicle_model: string | null;
          client_vehicle_reg: string | null;
          counterparty_id: string | null;
          created_at: string | null;
          created_by: string;
          id: string;
          is_ready_for_pickup: boolean | null;
          lifecycle_status: Database['public']['Enums']['lifecycle_status'];
          machine_type: Database['public']['Enums']['service_order_machine_type'];
          mechanic_note: string | null;
          mechanic_pay: number | null;
          odometer_end: number | null;
          odometer_start: number | null;
          order_number: number;
          payment_received: boolean;
          priority: string;
          problem_description: string | null;
          problem_photo_urls: string[] | null;
          second_mechanic_id: string | null;
          second_mechanic_pay: number | null;
          status: string;
          updated_at: string | null;
        };
        Insert: {
          admin_note?: string | null;
          ai_generated_text?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          asset_id?: string | null;
          assigned_mechanic_id?: string | null;
          cancelled_reason?: string | null;
          client_name?: string | null;
          client_phone?: string | null;
          client_vehicle_brand?: string | null;
          client_vehicle_id?: string | null;
          client_vehicle_model?: string | null;
          client_vehicle_reg?: string | null;
          counterparty_id?: string | null;
          created_at?: string | null;
          created_by: string;
          id?: string;
          is_ready_for_pickup?: boolean | null;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          machine_type?: Database['public']['Enums']['service_order_machine_type'];
          mechanic_note?: string | null;
          mechanic_pay?: number | null;
          odometer_end?: number | null;
          odometer_start?: number | null;
          order_number?: number;
          payment_received?: boolean;
          priority?: string;
          problem_description?: string | null;
          problem_photo_urls?: string[] | null;
          second_mechanic_id?: string | null;
          second_mechanic_pay?: number | null;
          status?: string;
          updated_at?: string | null;
        };
        Update: {
          admin_note?: string | null;
          ai_generated_text?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          asset_id?: string | null;
          assigned_mechanic_id?: string | null;
          cancelled_reason?: string | null;
          client_name?: string | null;
          client_phone?: string | null;
          client_vehicle_brand?: string | null;
          client_vehicle_id?: string | null;
          client_vehicle_model?: string | null;
          client_vehicle_reg?: string | null;
          counterparty_id?: string | null;
          created_at?: string | null;
          created_by?: string;
          id?: string;
          is_ready_for_pickup?: boolean | null;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          machine_type?: Database['public']['Enums']['service_order_machine_type'];
          mechanic_note?: string | null;
          mechanic_pay?: number | null;
          odometer_end?: number | null;
          odometer_start?: number | null;
          order_number?: number;
          payment_received?: boolean;
          priority?: string;
          problem_description?: string | null;
          problem_photo_urls?: string[] | null;
          second_mechanic_id?: string | null;
          second_mechanic_pay?: number | null;
          status?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'service_orders_approved_by_fkey';
            columns: ['approved_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_orders_asset_id_fkey';
            columns: ['asset_id'];
            isOneToOne: false;
            referencedRelation: 'assets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_orders_assigned_mechanic_id_fkey';
            columns: ['assigned_mechanic_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_orders_client_vehicle_id_fkey';
            columns: ['client_vehicle_id'];
            isOneToOne: false;
            referencedRelation: 'client_vehicles';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_orders_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_orders_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'service_orders_second_mechanic_id_fkey';
            columns: ['second_mechanic_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      shuttle_logs: {
        Row: {
          base_price_snapshot: number;
          cancelled_reason: string | null;
          client_amount: number;
          counterparty_id: string | null;
          created_at: string;
          created_by: string | null;
          direction_type: string;
          driver_amount: number;
          driver_id: string;
          formatted_line: string;
          id: string;
          idempotency_key: string;
          included_stops_snapshot: number;
          invoice_status: string;
          is_extra: boolean;
          is_internal: boolean;
          lifecycle_status: Database['public']['Enums']['lifecycle_status'];
          notes: string | null;
          organization_id: string;
          payroll_transaction_id: string | null;
          per_stop_snapshot: number;
          receivable_id: string | null;
          route_id: string;
          stops_count: number;
          stops_snapshot: Json;
          updated_at: string;
          work_date: string;
        };
        Insert: {
          base_price_snapshot?: number;
          cancelled_reason?: string | null;
          client_amount?: number;
          counterparty_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          direction_type?: string;
          driver_amount?: number;
          driver_id: string;
          formatted_line: string;
          id?: string;
          idempotency_key: string;
          included_stops_snapshot?: number;
          invoice_status?: string;
          is_extra?: boolean;
          is_internal?: boolean;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          notes?: string | null;
          organization_id: string;
          payroll_transaction_id?: string | null;
          per_stop_snapshot?: number;
          receivable_id?: string | null;
          route_id: string;
          stops_count?: number;
          stops_snapshot?: Json;
          updated_at?: string;
          work_date: string;
        };
        Update: {
          base_price_snapshot?: number;
          cancelled_reason?: string | null;
          client_amount?: number;
          counterparty_id?: string | null;
          created_at?: string;
          created_by?: string | null;
          direction_type?: string;
          driver_amount?: number;
          driver_id?: string;
          formatted_line?: string;
          id?: string;
          idempotency_key?: string;
          included_stops_snapshot?: number;
          invoice_status?: string;
          is_extra?: boolean;
          is_internal?: boolean;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          notes?: string | null;
          organization_id?: string;
          payroll_transaction_id?: string | null;
          per_stop_snapshot?: number;
          receivable_id?: string | null;
          route_id?: string;
          stops_count?: number;
          stops_snapshot?: Json;
          updated_at?: string;
          work_date?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shuttle_logs_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shuttle_logs_driver_id_fkey';
            columns: ['driver_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shuttle_logs_payroll_transaction_id_fkey';
            columns: ['payroll_transaction_id'];
            isOneToOne: false;
            referencedRelation: 'transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shuttle_logs_receivable_id_fkey';
            columns: ['receivable_id'];
            isOneToOne: false;
            referencedRelation: 'manual_receivables';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'shuttle_logs_route_id_fkey';
            columns: ['route_id'];
            isOneToOne: false;
            referencedRelation: 'shuttle_routes';
            referencedColumns: ['id'];
          },
        ];
      };
      shuttle_route_stops: {
        Row: {
          address: string;
          created_at: string;
          id: string;
          is_active: boolean;
          organization_id: string;
          route_id: string;
          sort_order: number;
          updated_at: string;
        };
        Insert: {
          address: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          organization_id: string;
          route_id: string;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          address?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          organization_id?: string;
          route_id?: string;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shuttle_route_stops_route_id_fkey';
            columns: ['route_id'];
            isOneToOne: false;
            referencedRelation: 'shuttle_routes';
            referencedColumns: ['id'];
          },
        ];
      };
      shuttle_routes: {
        Row: {
          base_price: number;
          counterparty_id: string | null;
          created_at: string;
          destination_name: string;
          has_stops: boolean;
          id: string;
          included_stops_count: number;
          is_active: boolean;
          is_internal: boolean;
          name: string;
          organization_id: string;
          origin_name: string;
          per_stop_price: number;
          sort_order: number;
          updated_at: string;
        };
        Insert: {
          base_price?: number;
          counterparty_id?: string | null;
          created_at?: string;
          destination_name: string;
          has_stops?: boolean;
          id?: string;
          included_stops_count?: number;
          is_active?: boolean;
          is_internal?: boolean;
          name: string;
          organization_id: string;
          origin_name: string;
          per_stop_price?: number;
          sort_order?: number;
          updated_at?: string;
        };
        Update: {
          base_price?: number;
          counterparty_id?: string | null;
          created_at?: string;
          destination_name?: string;
          has_stops?: boolean;
          id?: string;
          included_stops_count?: number;
          is_active?: boolean;
          is_internal?: boolean;
          name?: string;
          organization_id?: string;
          origin_name?: string;
          per_stop_price?: number;
          sort_order?: number;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'shuttle_routes_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
        ];
      };
      sto_settings: {
        Row: {
          company_address: string;
          company_name: string;
          company_phone: string;
          hourly_rate: number;
          hourly_rate_own: number;
          id: string;
          updated_at: string | null;
          updated_by: string | null;
        };
        Insert: {
          company_address?: string;
          company_name?: string;
          company_phone?: string;
          hourly_rate?: number;
          hourly_rate_own?: number;
          id?: string;
          updated_at?: string | null;
          updated_by?: string | null;
        };
        Update: {
          company_address?: string;
          company_name?: string;
          company_phone?: string;
          hourly_rate?: number;
          hourly_rate_own?: number;
          id?: string;
          updated_at?: string | null;
          updated_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'sto_settings_updated_by_fkey';
            columns: ['updated_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      transaction_categories: {
        Row: {
          code: string;
          created_at: string | null;
          direction: Database['public']['Enums']['transaction_direction'];
          id: string;
          is_active: boolean | null;
          name: string;
        };
        Insert: {
          code: string;
          created_at?: string | null;
          direction: Database['public']['Enums']['transaction_direction'];
          id?: string;
          is_active?: boolean | null;
          name: string;
        };
        Update: {
          code?: string;
          created_at?: string | null;
          direction?: Database['public']['Enums']['transaction_direction'];
          id?: string;
          is_active?: boolean | null;
          name?: string;
        };
        Relationships: [];
      };
      transactions: {
        Row: {
          amount: number;
          asset_id: string | null;
          cancelled_reason: string | null;
          category_id: string;
          counterparty_id: string | null;
          created_at: string | null;
          created_by: string;
          description: string | null;
          direction: Database['public']['Enums']['transaction_direction'];
          employee_confirmed: boolean | null;
          from_wallet_id: string | null;
          fuel_liters: number | null;
          id: string;
          idempotency_key: string;
          lifecycle_status: Database['public']['Enums']['lifecycle_status'];
          photo_url: string | null;
          related_user_id: string | null;
          service_order_id: string | null;
          settlement_status: Database['public']['Enums']['settlement_status'];
          to_wallet_id: string | null;
          transaction_date: string;
          trip_id: string | null;
          trip_order_id: string | null;
          updated_at: string | null;
        };
        Insert: {
          amount: number;
          asset_id?: string | null;
          cancelled_reason?: string | null;
          category_id: string;
          counterparty_id?: string | null;
          created_at?: string | null;
          created_by: string;
          description?: string | null;
          direction: Database['public']['Enums']['transaction_direction'];
          employee_confirmed?: boolean | null;
          from_wallet_id?: string | null;
          fuel_liters?: number | null;
          id?: string;
          idempotency_key: string;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          photo_url?: string | null;
          related_user_id?: string | null;
          service_order_id?: string | null;
          settlement_status?: Database['public']['Enums']['settlement_status'];
          to_wallet_id?: string | null;
          transaction_date?: string;
          trip_id?: string | null;
          trip_order_id?: string | null;
          updated_at?: string | null;
        };
        Update: {
          amount?: number;
          asset_id?: string | null;
          cancelled_reason?: string | null;
          category_id?: string;
          counterparty_id?: string | null;
          created_at?: string | null;
          created_by?: string;
          description?: string | null;
          direction?: Database['public']['Enums']['transaction_direction'];
          employee_confirmed?: boolean | null;
          from_wallet_id?: string | null;
          fuel_liters?: number | null;
          id?: string;
          idempotency_key?: string;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          photo_url?: string | null;
          related_user_id?: string | null;
          service_order_id?: string | null;
          settlement_status?: Database['public']['Enums']['settlement_status'];
          to_wallet_id?: string | null;
          transaction_date?: string;
          trip_id?: string | null;
          trip_order_id?: string | null;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'fk_transactions_service_order';
            columns: ['service_order_id'];
            isOneToOne: false;
            referencedRelation: 'service_orders';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'transactions_asset_id_fkey';
            columns: ['asset_id'];
            isOneToOne: false;
            referencedRelation: 'assets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'transactions_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'transaction_categories';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'transactions_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'transactions_created_by_fkey';
            columns: ['created_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'transactions_from_wallet_id_fkey';
            columns: ['from_wallet_id'];
            isOneToOne: false;
            referencedRelation: 'wallets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'transactions_related_user_id_fkey';
            columns: ['related_user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'transactions_to_wallet_id_fkey';
            columns: ['to_wallet_id'];
            isOneToOne: false;
            referencedRelation: 'wallets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'transactions_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'transactions_trip_order_id_fkey';
            columns: ['trip_order_id'];
            isOneToOne: false;
            referencedRelation: 'trip_orders';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_expenses: {
        Row: {
          amount: number;
          category_id: string;
          created_at: string | null;
          description: string | null;
          fuel_liters: number | null;
          id: string;
          idempotency_key: string;
          linked_expense_tx_id: string | null;
          payment_method: string;
          receipt_photo: string | null;
          trip_id: string;
        };
        Insert: {
          amount: number;
          category_id: string;
          created_at?: string | null;
          description?: string | null;
          fuel_liters?: number | null;
          id?: string;
          idempotency_key: string;
          linked_expense_tx_id?: string | null;
          payment_method: string;
          receipt_photo?: string | null;
          trip_id: string;
        };
        Update: {
          amount?: number;
          category_id?: string;
          created_at?: string | null;
          description?: string | null;
          fuel_liters?: number | null;
          id?: string;
          idempotency_key?: string;
          linked_expense_tx_id?: string | null;
          payment_method?: string;
          receipt_photo?: string | null;
          trip_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_expenses_category_id_fkey';
            columns: ['category_id'];
            isOneToOne: false;
            referencedRelation: 'transaction_categories';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_expenses_linked_expense_tx_id_fkey';
            columns: ['linked_expense_tx_id'];
            isOneToOne: false;
            referencedRelation: 'transactions';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_expenses_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trip_orders: {
        Row: {
          amount: number;
          cancelled_reason: string | null;
          counterparty_id: string | null;
          created_at: string | null;
          description: string | null;
          direction: string;
          driver_car_pay: number;
          driver_loader_pay: number;
          driver_pay: number;
          id: string;
          idempotency_key: string;
          invoice_date: string | null;
          invoice_number: string | null;
          invoice_paid_at: string | null;
          invoice_status: string;
          is_driver_loader: boolean;
          lifecycle_status: Database['public']['Enums']['lifecycle_status'];
          loader_id: string | null;
          loader_pay: number;
          loader2_id: string | null;
          loader2_pay: number;
          loaders_data: Json;
          payment_method: Database['public']['Enums']['payment_method'];
          settlement_status: Database['public']['Enums']['settlement_status'];
          trip_id: string;
          updated_at: string | null;
        };
        Insert: {
          amount: number;
          cancelled_reason?: string | null;
          counterparty_id?: string | null;
          created_at?: string | null;
          description?: string | null;
          direction?: string;
          driver_car_pay?: number;
          driver_loader_pay?: number;
          driver_pay?: number;
          id?: string;
          idempotency_key: string;
          invoice_date?: string | null;
          invoice_number?: string | null;
          invoice_paid_at?: string | null;
          invoice_status?: string;
          is_driver_loader?: boolean;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          loader_id?: string | null;
          loader_pay?: number;
          loader2_id?: string | null;
          loader2_pay?: number;
          loaders_data?: Json;
          payment_method: Database['public']['Enums']['payment_method'];
          settlement_status?: Database['public']['Enums']['settlement_status'];
          trip_id: string;
          updated_at?: string | null;
        };
        Update: {
          amount?: number;
          cancelled_reason?: string | null;
          counterparty_id?: string | null;
          created_at?: string | null;
          description?: string | null;
          direction?: string;
          driver_car_pay?: number;
          driver_loader_pay?: number;
          driver_pay?: number;
          id?: string;
          idempotency_key?: string;
          invoice_date?: string | null;
          invoice_number?: string | null;
          invoice_paid_at?: string | null;
          invoice_status?: string;
          is_driver_loader?: boolean;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          loader_id?: string | null;
          loader_pay?: number;
          loader2_id?: string | null;
          loader2_pay?: number;
          loaders_data?: Json;
          payment_method?: Database['public']['Enums']['payment_method'];
          settlement_status?: Database['public']['Enums']['settlement_status'];
          trip_id?: string;
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'trip_orders_counterparty_id_fkey';
            columns: ['counterparty_id'];
            isOneToOne: false;
            referencedRelation: 'counterparties';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_orders_loader_id_fkey';
            columns: ['loader_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_orders_loader2_id_fkey';
            columns: ['loader2_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trip_orders_trip_id_fkey';
            columns: ['trip_id'];
            isOneToOne: false;
            referencedRelation: 'trips';
            referencedColumns: ['id'];
          },
        ];
      };
      trips: {
        Row: {
          admin_note: string | null;
          approved_at: string | null;
          approved_by: string | null;
          asset_id: string;
          created_at: string | null;
          driver_id: string;
          driver_note: string | null;
          ended_at: string | null;
          id: string;
          lifecycle_status: Database['public']['Enums']['lifecycle_status'];
          loader_id: string | null;
          loader2_id: string | null;
          loaders_count: number;
          odometer_end: number | null;
          odometer_photo_end_url: string | null;
          odometer_photo_start_url: string | null;
          odometer_start: number;
          started_at: string;
          status: Database['public']['Enums']['trip_status'];
          trip_number: number;
          trip_type: Database['public']['Enums']['trip_type'];
          updated_at: string | null;
        };
        Insert: {
          admin_note?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          asset_id: string;
          created_at?: string | null;
          driver_id: string;
          driver_note?: string | null;
          ended_at?: string | null;
          id?: string;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          loader_id?: string | null;
          loader2_id?: string | null;
          loaders_count?: number;
          odometer_end?: number | null;
          odometer_photo_end_url?: string | null;
          odometer_photo_start_url?: string | null;
          odometer_start: number;
          started_at?: string;
          status?: Database['public']['Enums']['trip_status'];
          trip_number?: number;
          trip_type?: Database['public']['Enums']['trip_type'];
          updated_at?: string | null;
        };
        Update: {
          admin_note?: string | null;
          approved_at?: string | null;
          approved_by?: string | null;
          asset_id?: string;
          created_at?: string | null;
          driver_id?: string;
          driver_note?: string | null;
          ended_at?: string | null;
          id?: string;
          lifecycle_status?: Database['public']['Enums']['lifecycle_status'];
          loader_id?: string | null;
          loader2_id?: string | null;
          loaders_count?: number;
          odometer_end?: number | null;
          odometer_photo_end_url?: string | null;
          odometer_photo_start_url?: string | null;
          odometer_start?: number;
          started_at?: string;
          status?: Database['public']['Enums']['trip_status'];
          trip_number?: number;
          trip_type?: Database['public']['Enums']['trip_type'];
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'trips_approved_by_fkey';
            columns: ['approved_by'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_asset_id_fkey';
            columns: ['asset_id'];
            isOneToOne: false;
            referencedRelation: 'assets';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_driver_id_fkey';
            columns: ['driver_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_loader_id_fkey';
            columns: ['loader_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'trips_loader2_id_fkey';
            columns: ['loader2_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      users: {
        Row: {
          auto_settle: boolean;
          created_at: string | null;
          current_asset_id: string | null;
          id: string;
          is_active: boolean | null;
          max_user_id: string | null;
          mechanic_salary_pct: number | null;
          name: string;
          notes: string | null;
          phone: string | null;
          pin_code: string | null;
          pin_encrypted: string | null;
          roles: Database['public']['Enums']['user_role'][];
          updated_at: string | null;
        };
        Insert: {
          auto_settle?: boolean;
          created_at?: string | null;
          current_asset_id?: string | null;
          id?: string;
          is_active?: boolean | null;
          max_user_id?: string | null;
          mechanic_salary_pct?: number | null;
          name: string;
          notes?: string | null;
          phone?: string | null;
          pin_code?: string | null;
          pin_encrypted?: string | null;
          roles?: Database['public']['Enums']['user_role'][];
          updated_at?: string | null;
        };
        Update: {
          auto_settle?: boolean;
          created_at?: string | null;
          current_asset_id?: string | null;
          id?: string;
          is_active?: boolean | null;
          max_user_id?: string | null;
          mechanic_salary_pct?: number | null;
          name?: string;
          notes?: string | null;
          phone?: string | null;
          pin_code?: string | null;
          pin_encrypted?: string | null;
          roles?: Database['public']['Enums']['user_role'][];
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'fk_users_current_asset';
            columns: ['current_asset_id'];
            isOneToOne: false;
            referencedRelation: 'assets';
            referencedColumns: ['id'];
          },
        ];
      };
      wallets: {
        Row: {
          created_at: string | null;
          id: string;
          is_active: boolean | null;
          legal_entity_id: string | null;
          name: string;
          owner_user_id: string | null;
          type: Database['public']['Enums']['wallet_type'];
          updated_at: string | null;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          legal_entity_id?: string | null;
          name: string;
          owner_user_id?: string | null;
          type: Database['public']['Enums']['wallet_type'];
          updated_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          is_active?: boolean | null;
          legal_entity_id?: string | null;
          name?: string;
          owner_user_id?: string | null;
          type?: Database['public']['Enums']['wallet_type'];
          updated_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'wallets_legal_entity_id_fkey';
            columns: ['legal_entity_id'];
            isOneToOne: false;
            referencedRelation: 'legal_entities';
            referencedColumns: ['id'];
          },
          {
            foreignKeyName: 'wallets_owner_user_id_fkey';
            columns: ['owner_user_id'];
            isOneToOne: false;
            referencedRelation: 'users';
            referencedColumns: ['id'];
          },
        ];
      };
      work_catalog: {
        Row: {
          applicable_asset_type_ids: string[] | null;
          category: string | null;
          code: string | null;
          created_at: string | null;
          default_price_client: number;
          default_price_client_valdai: number | null;
          description: string | null;
          id: string;
          internal_cost_rate: number;
          is_active: boolean | null;
          name: string;
          norm_minutes: number;
          norm_minutes_valdai: number | null;
          updated_at: string | null;
        };
        Insert: {
          applicable_asset_type_ids?: string[] | null;
          category?: string | null;
          code?: string | null;
          created_at?: string | null;
          default_price_client?: number;
          default_price_client_valdai?: number | null;
          description?: string | null;
          id?: string;
          internal_cost_rate?: number;
          is_active?: boolean | null;
          name: string;
          norm_minutes?: number;
          norm_minutes_valdai?: number | null;
          updated_at?: string | null;
        };
        Update: {
          applicable_asset_type_ids?: string[] | null;
          category?: string | null;
          code?: string | null;
          created_at?: string | null;
          default_price_client?: number;
          default_price_client_valdai?: number | null;
          description?: string | null;
          id?: string;
          internal_cost_rate?: number;
          is_active?: boolean | null;
          name?: string;
          norm_minutes?: number;
          norm_minutes_valdai?: number | null;
          updated_at?: string | null;
        };
        Relationships: [];
      };
      work_time_logs: {
        Row: {
          created_at: string | null;
          id: string;
          manual_entry: boolean | null;
          pause_reason: string | null;
          pause_reason_text: string | null;
          service_order_work_id: string;
          started_at: string;
          status: string;
          stopped_at: string | null;
        };
        Insert: {
          created_at?: string | null;
          id?: string;
          manual_entry?: boolean | null;
          pause_reason?: string | null;
          pause_reason_text?: string | null;
          service_order_work_id: string;
          started_at?: string;
          status?: string;
          stopped_at?: string | null;
        };
        Update: {
          created_at?: string | null;
          id?: string;
          manual_entry?: boolean | null;
          pause_reason?: string | null;
          pause_reason_text?: string | null;
          service_order_work_id?: string;
          started_at?: string;
          status?: string;
          stopped_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: 'work_time_logs_service_order_work_id_fkey';
            columns: ['service_order_work_id'];
            isOneToOne: false;
            referencedRelation: 'service_order_works';
            referencedColumns: ['id'];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      auth_user_roles: {
        Args: never;
        Returns: Database['public']['Enums']['user_role'][];
      };
      is_admin_or_owner: { Args: never; Returns: boolean };
      show_limit: { Args: never; Returns: number };
      show_trgm: { Args: { '': string }; Returns: string[] };
      trigger_wialon_telematics_sync: { Args: never; Returns: number | null };
    };
    Enums: {
      asset_status: 'active' | 'repair' | 'reserve' | 'sold' | 'written_off';
      counterparty_type: 'client' | 'supplier' | 'both';
      defect_status: 'open' | 'planned' | 'fixed' | 'dismissed';
      defect_urgency: 'critical' | 'soon' | 'low';
      lifecycle_status: 'draft' | 'approved' | 'returned' | 'cancelled';
      payment_method: 'cash' | 'qr' | 'bank_invoice' | 'debt_cash' | 'card_driver';
      service_order_machine_type: 'own' | 'client';
      settlement_status: 'pending' | 'completed';
      transaction_direction: 'income' | 'expense' | 'transfer';
      trip_status: 'in_progress' | 'completed' | 'cancelled';
      trip_type: 'local' | 'intercity' | 'moving' | 'hourly';
      user_role:
        | 'owner'
        | 'admin'
        | 'driver'
        | 'loader'
        | 'mechanic'
        | 'mechanic_lead'
        | 'accountant'
        | 'welder'
        | 'painter'
        | 'electrician'
        | 'handyman';
      wallet_type:
        | 'bank_account'
        | 'cash_register'
        | 'fuel_card'
        | 'driver_accountable'
        | 'owner_personal'
        | 'company_card';
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
    : never = never,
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
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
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
    | keyof DefaultSchema['Tables']
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
    : never = never,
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
    | keyof DefaultSchema['Enums']
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
    ? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema['CompositeTypes']
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
    ? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      asset_status: ['active', 'repair', 'reserve', 'sold', 'written_off'],
      counterparty_type: ['client', 'supplier', 'both'],
      defect_status: ['open', 'planned', 'fixed', 'dismissed'],
      defect_urgency: ['critical', 'soon', 'low'],
      lifecycle_status: ['draft', 'approved', 'returned', 'cancelled'],
      payment_method: ['cash', 'qr', 'bank_invoice', 'debt_cash', 'card_driver'],
      service_order_machine_type: ['own', 'client'],
      settlement_status: ['pending', 'completed'],
      transaction_direction: ['income', 'expense', 'transfer'],
      trip_status: ['in_progress', 'completed', 'cancelled'],
      trip_type: ['local', 'intercity', 'moving', 'hourly'],
      user_role: [
        'owner',
        'admin',
        'driver',
        'loader',
        'mechanic',
        'mechanic_lead',
        'accountant',
        'welder',
        'painter',
        'electrician',
        'handyman',
      ],
      wallet_type: [
        'bank_account',
        'cash_register',
        'fuel_card',
        'driver_accountable',
        'owner_personal',
        'company_card',
      ],
    },
  },
} as const;
