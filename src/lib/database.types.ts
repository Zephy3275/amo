// Types of the database as the Neon Data API exposes it, for
// NeonPostgrestClient<Database>. Kept by hand in the format of
// `supabase gen types typescript` (that generator needs Docker). When a
// migration in db/migrations adds or changes a table, view or function,
// update the matching entry here.

export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      app_settings: {
        Row: {
          default_facility_id: string | null
          id: string
          managers_see_owner_customers: boolean
          singleton: boolean
          track_stock: boolean
          updated_at: string
        }
        Insert: {
          default_facility_id?: string | null
          id?: string
          managers_see_owner_customers?: boolean
          singleton?: boolean
          track_stock?: boolean
          updated_at?: string
        }
        Update: {
          default_facility_id?: string | null
          id?: string
          managers_see_owner_customers?: boolean
          singleton?: boolean
          track_stock?: boolean
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "app_settings_default_facility_id_fkey"
            columns: ["default_facility_id"]
            isOneToOne: false
            referencedRelation: "facilities"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_log: {
        Row: {
          action: string
          after: Json | null
          at: string
          before: Json | null
          id: number
          row_id: string | null
          table_name: string
          user_id: string | null
        }
        Insert: {
          action: string
          after?: Json | null
          at?: string
          before?: Json | null
          id?: never
          row_id?: string | null
          table_name: string
          user_id?: string | null
        }
        Update: {
          action?: string
          after?: Json | null
          at?: string
          before?: Json | null
          id?: never
          row_id?: string | null
          table_name?: string
          user_id?: string | null
        }
        Relationships: []
      }
      customer_shares: {
        Row: {
          active: boolean
          customer_id: string
          id: string
          salesperson_id: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          customer_id: string
          id?: string
          salesperson_id: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          customer_id?: string
          id?: string
          salesperson_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_shares_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_shares_salesperson_id_fkey"
            columns: ["salesperson_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          active: boolean
          address: string | null
          area: string | null
          created_at: string
          credit_currency: Database["public"]["Enums"]["currency_code"]
          credit_limit: number
          for_everyone: boolean
          id: string
          map_url: string | null
          name: string
          notes: string | null
          phone: string | null
          phone2: string | null
          /** A place in the file storage, never the picture itself (lib/photos.ts). */
          photo: string | null
          salesperson_id: string | null
          terms_days: number
          type: string
          user_id: string | null
        }
        Insert: {
          active?: boolean
          address?: string | null
          area?: string | null
          created_at?: string
          credit_currency?: Database["public"]["Enums"]["currency_code"]
          credit_limit?: number
          for_everyone?: boolean
          id?: string
          map_url?: string | null
          /** Empty: the database fills in the phone number. */
          name?: string | null
          notes?: string | null
          phone?: string | null
          phone2?: string | null
          photo?: string | null
          salesperson_id?: string | null
          terms_days?: number
          type?: string
          user_id?: string | null
        }
        Update: {
          active?: boolean
          address?: string | null
          area?: string | null
          created_at?: string
          credit_currency?: Database["public"]["Enums"]["currency_code"]
          credit_limit?: number
          for_everyone?: boolean
          id?: string
          map_url?: string | null
          name?: string | null
          notes?: string | null
          phone?: string | null
          phone2?: string | null
          photo?: string | null
          salesperson_id?: string | null
          terms_days?: number
          type?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "customers_salesperson_id_fkey"
            columns: ["salesperson_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      exchange_rates: {
        Row: {
          created_at: string
          created_by: string
          id: string
          khr_per_usd: number
          note: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string
          id?: string
          khr_per_usd: number
          note?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          id?: string
          khr_per_usd?: number
          note?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "exchange_rates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      facilities: {
        Row: {
          active: boolean
          code: string
          created_at: string
          id: string
          location: string | null
          name: string
          type: string
        }
        Insert: {
          active?: boolean
          code: string
          created_at?: string
          id?: string
          location?: string | null
          name: string
          type: string
        }
        Update: {
          active?: boolean
          code?: string
          created_at?: string
          id?: string
          location?: string | null
          name?: string
          type?: string
        }
        Relationships: []
      }
      order_items: {
        Row: {
          id: string
          line_total: number | null
          order_id: string
          product_id: string
          is_sample: boolean
          pack_size: number
          price_override: number | null
          qty: number
          tank_id: string | null
          unit_price: number
        }
        Insert: {
          id?: string
          line_total?: never
          order_id: string
          product_id: string
          is_sample?: boolean
          pack_size?: number
          price_override?: number | null
          qty: number
          tank_id?: string | null
          unit_price: number
        }
        Update: {
          id?: string
          line_total?: never
          order_id?: string
          product_id?: string
          is_sample?: boolean
          pack_size?: number
          price_override?: number | null
          qty?: number
          tank_id?: string | null
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_tank_id_fkey"
            columns: ["tank_id"]
            isOneToOne: false
            referencedRelation: "tanks"
            referencedColumns: ["id"]
          },
        ]
      }
      order_salespeople: {
        Row: {
          created_at: string
          id: string
          order_id: string
          role: Database["public"]["Enums"]["user_role"]
          salesperson_id: string
          shared: boolean
        }
        Insert: {
          created_at?: string
          id?: string
          order_id: string
          role: Database["public"]["Enums"]["user_role"]
          salesperson_id: string
          shared: boolean
        }
        Update: {
          created_at?: string
          id?: string
          order_id?: string
          role?: Database["public"]["Enums"]["user_role"]
          salesperson_id?: string
          shared?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "order_salespeople_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_salespeople_salesperson_id_fkey"
            columns: ["salesperson_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          code: string
          confirmed_at: string | null
          created_at: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          customer_id: string
          discount: number
          due_date: string | null
          facility_id: string
          id: string
          khr_per_usd: number | null
          notes: string | null
          status: Database["public"]["Enums"]["order_status"]
        }
        Insert: {
          code: string
          confirmed_at?: string | null
          created_at?: string
          created_by: string
          currency: Database["public"]["Enums"]["currency_code"]
          customer_id: string
          discount?: number
          due_date?: string | null
          facility_id: string
          id?: string
          khr_per_usd?: number | null
          notes?: string | null
          status?: Database["public"]["Enums"]["order_status"]
        }
        Update: {
          code?: string
          confirmed_at?: string | null
          created_at?: string
          created_by?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          customer_id?: string
          discount?: number
          due_date?: string | null
          facility_id?: string
          id?: string
          khr_per_usd?: number | null
          notes?: string | null
          status?: Database["public"]["Enums"]["order_status"]
        }
        Relationships: [
          {
            foreignKeyName: "orders_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_facility_id_fkey"
            columns: ["facility_id"]
            isOneToOne: false
            referencedRelation: "facilities"
            referencedColumns: ["id"]
          },
        ]
      }
      pay_rates: {
        Row: {
          created_at: string
          created_by: string
          first_boxes: number | null
          from_month: string
          id: string
          own_percent: number | null
          salesperson_id: string | null
          shared_percent: number | null
          usd_after: number | null
          usd_per_box: number | null
        }
        Insert: {
          created_at?: string
          created_by?: string
          first_boxes?: number | null
          from_month: string
          id?: string
          own_percent?: number | null
          salesperson_id?: string | null
          shared_percent?: number | null
          usd_after?: number | null
          usd_per_box?: number | null
        }
        Update: {
          created_at?: string
          created_by?: string
          first_boxes?: number | null
          from_month?: string
          id?: string
          own_percent?: number | null
          salesperson_id?: string | null
          shared_percent?: number | null
          usd_after?: number | null
          usd_per_box?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "pay_rates_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pay_rates_salesperson_id_fkey"
            columns: ["salesperson_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      pay_statements: {
        Row: {
          counted_boxes: number | null
          first_boxes: number | null
          id: string
          month: string
          own_boxes: number
          own_khr: number
          own_percent: number
          own_usd: number
          paid_at: string
          paid_by: string
          pay_khr: number
          pay_usd: number
          salesperson_id: string
          shared_boxes: number
          shared_khr: number
          shared_percent: number
          shared_usd: number
          usd_after: number | null
          usd_per_box: number
          void_reason: string | null
          voided_at: string | null
          voided_by: string | null
        }
        Insert: {
          counted_boxes?: number | null
          first_boxes?: number | null
          id?: string
          month: string
          own_boxes: number
          own_khr: number
          own_percent: number
          own_usd: number
          paid_at?: string
          paid_by: string
          pay_khr: number
          pay_usd: number
          salesperson_id: string
          shared_boxes: number
          shared_khr: number
          shared_percent: number
          shared_usd: number
          usd_after?: number | null
          usd_per_box: number
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Update: {
          counted_boxes?: number | null
          first_boxes?: number | null
          id?: string
          month?: string
          own_boxes?: number
          own_khr?: number
          own_percent?: number
          own_usd?: number
          paid_at?: string
          paid_by?: string
          pay_khr?: number
          pay_usd?: number
          salesperson_id?: string
          shared_boxes?: number
          shared_khr?: number
          shared_percent?: number
          shared_usd?: number
          usd_after?: number | null
          usd_per_box?: number
          void_reason?: string | null
          voided_at?: string | null
          voided_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pay_statements_paid_by_fkey"
            columns: ["paid_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pay_statements_salesperson_id_fkey"
            columns: ["salesperson_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pay_statements_voided_by_fkey"
            columns: ["voided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          method: Database["public"]["Enums"]["payment_method"]
          order_id: string
          paid_at: string
          received_by: string
          reference: string | null
          void_reason: string | null
          voided_at: string | null
        }
        Insert: {
          amount: number
          currency: Database["public"]["Enums"]["currency_code"]
          id?: string
          method: Database["public"]["Enums"]["payment_method"]
          order_id: string
          paid_at?: string
          received_by: string
          reference?: string | null
          void_reason?: string | null
          voided_at?: string | null
        }
        Update: {
          amount?: number
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          method?: Database["public"]["Enums"]["payment_method"]
          order_id?: string
          paid_at?: string
          received_by?: string
          reference?: string | null
          void_reason?: string | null
          voided_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_received_by_fkey"
            columns: ["received_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      product_box_tiers: {
        Row: {
          active: boolean
          box_id: string
          box_price: number
          id: string
          min_boxes: number
          updated_at: string
        }
        Insert: {
          active?: boolean
          box_id: string
          box_price: number
          id?: string
          min_boxes: number
          updated_at?: string
        }
        Update: {
          active?: boolean
          box_id?: string
          box_price?: number
          id?: string
          min_boxes?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_box_tiers_box_id_fkey"
            columns: ["box_id"]
            isOneToOne: false
            referencedRelation: "product_boxes"
            referencedColumns: ["id"]
          },
        ]
      }
      product_boxes: {
        Row: {
          active: boolean
          bottles: number
          box_price: number | null
          id: string
          product_id: string
          updated_at: string
        }
        Insert: {
          active?: boolean
          bottles: number
          box_price?: number | null
          id?: string
          product_id: string
          updated_at?: string
        }
        Update: {
          active?: boolean
          bottles?: number
          box_price?: number | null
          id?: string
          product_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_boxes_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_costs: {
        Row: {
          cost_price: number
          currency: Database["public"]["Enums"]["currency_code"]
          effective_from: string
          id: string
          product_id: string
        }
        Insert: {
          cost_price: number
          currency: Database["public"]["Enums"]["currency_code"]
          effective_from?: string
          id?: string
          product_id: string
        }
        Update: {
          cost_price?: number
          currency?: Database["public"]["Enums"]["currency_code"]
          effective_from?: string
          id?: string
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "product_costs_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      production_batches: {
        Row: {
          actual_qty: number | null
          code: string
          completed_at: string | null
          created_at: string
          facility_id: string
          id: string
          output_tank_id: string | null
          product_id: string
          scheduled_for: string | null
          status: Database["public"]["Enums"]["batch_status"]
          supervisor_id: string | null
          target_qty: number
        }
        Insert: {
          actual_qty?: number | null
          code: string
          completed_at?: string | null
          created_at?: string
          facility_id: string
          id?: string
          output_tank_id?: string | null
          product_id: string
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["batch_status"]
          supervisor_id?: string | null
          target_qty: number
        }
        Update: {
          actual_qty?: number | null
          code?: string
          completed_at?: string | null
          created_at?: string
          facility_id?: string
          id?: string
          output_tank_id?: string | null
          product_id?: string
          scheduled_for?: string | null
          status?: Database["public"]["Enums"]["batch_status"]
          supervisor_id?: string | null
          target_qty?: number
        }
        Relationships: [
          {
            foreignKeyName: "production_batches_facility_id_fkey"
            columns: ["facility_id"]
            isOneToOne: false
            referencedRelation: "facilities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_batches_output_tank_id_fkey"
            columns: ["output_tank_id"]
            isOneToOne: false
            referencedRelation: "tanks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_batches_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "production_batches_supervisor_id_fkey"
            columns: ["supervisor_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      products: {
        Row: {
          active: boolean
          boxes_only: boolean
          category: string
          currency: Database["public"]["Enums"]["currency_code"]
          id: string
          low_stock_at: number
          name_en: string
          name_km: string | null
          pack_litres: number | null
          pay_box_pieces: number | null
          price_varies: boolean
          sell_price: number
          sku: string
          unit: Database["public"]["Enums"]["product_unit"]
          updated_at: string
        }
        Insert: {
          active?: boolean
          boxes_only?: boolean
          category: string
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          low_stock_at?: number
          name_en: string
          name_km?: string | null
          pack_litres?: number | null
          pay_box_pieces?: number | null
          price_varies?: boolean
          sell_price: number
          sku: string
          unit: Database["public"]["Enums"]["product_unit"]
          updated_at?: string
        }
        Update: {
          active?: boolean
          boxes_only?: boolean
          category?: string
          currency?: Database["public"]["Enums"]["currency_code"]
          id?: string
          low_stock_at?: number
          name_en?: string
          name_km?: string | null
          pack_litres?: number | null
          pay_box_pieces?: number | null
          price_varies?: boolean
          sell_price?: number
          sku?: string
          unit?: Database["public"]["Enums"]["product_unit"]
          updated_at?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          active: boolean
          created_at: string
          facility_id: string | null
          full_name: string
          id: string
          role: Database["public"]["Enums"]["user_role"]
        }
        Insert: {
          active?: boolean
          created_at?: string
          facility_id?: string | null
          full_name: string
          id: string
          role?: Database["public"]["Enums"]["user_role"]
        }
        Update: {
          active?: boolean
          created_at?: string
          facility_id?: string | null
          full_name?: string
          id?: string
          role?: Database["public"]["Enums"]["user_role"]
        }
        Relationships: [
          {
            foreignKeyName: "profiles_facility_id_fkey"
            columns: ["facility_id"]
            isOneToOne: false
            referencedRelation: "facilities"
            referencedColumns: ["id"]
          },
        ]
      }
      stock_movements: {
        Row: {
          batch_id: string | null
          created_at: string
          created_by: string
          facility_id: string
          from_tank_id: string | null
          id: string
          order_id: string | null
          product_id: string
          qty: number
          reason: string | null
          to_tank_id: string | null
          type: Database["public"]["Enums"]["movement_type"]
        }
        Insert: {
          batch_id?: string | null
          created_at?: string
          created_by: string
          facility_id: string
          from_tank_id?: string | null
          id?: string
          order_id?: string | null
          product_id: string
          qty: number
          reason?: string | null
          to_tank_id?: string | null
          type: Database["public"]["Enums"]["movement_type"]
        }
        Update: {
          batch_id?: string | null
          created_at?: string
          created_by?: string
          facility_id?: string
          from_tank_id?: string | null
          id?: string
          order_id?: string | null
          product_id?: string
          qty?: number
          reason?: string | null
          to_tank_id?: string | null
          type?: Database["public"]["Enums"]["movement_type"]
        }
        Relationships: [
          {
            foreignKeyName: "stock_movements_batch_id_fkey"
            columns: ["batch_id"]
            isOneToOne: false
            referencedRelation: "production_batches"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_facility_id_fkey"
            columns: ["facility_id"]
            isOneToOne: false
            referencedRelation: "facilities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_from_tank_id_fkey"
            columns: ["from_tank_id"]
            isOneToOne: false
            referencedRelation: "tanks"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "stock_movements_to_tank_id_fkey"
            columns: ["to_tank_id"]
            isOneToOne: false
            referencedRelation: "tanks"
            referencedColumns: ["id"]
          },
        ]
      }
      tanks: {
        Row: {
          active: boolean
          capacity_l: number
          code: string
          facility_id: string
          id: string
          low_level_l: number
          name: string
          product_id: string | null
        }
        Insert: {
          active?: boolean
          capacity_l: number
          code: string
          facility_id: string
          id?: string
          low_level_l?: number
          name: string
          product_id?: string | null
        }
        Update: {
          active?: boolean
          capacity_l?: number
          code?: string
          facility_id?: string
          id?: string
          low_level_l?: number
          name?: string
          product_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "tanks_facility_id_fkey"
            columns: ["facility_id"]
            isOneToOne: false
            referencedRelation: "facilities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tanks_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      order_balances: {
        Row: {
          balance: number | null
          code: string | null
          confirmed_at: string | null
          created_at: string | null
          created_by: string | null
          currency: Database["public"]["Enums"]["currency_code"] | null
          customer_id: string | null
          customer_name: string | null
          customer_phone: string | null
          days_overdue: number | null
          discount: number | null
          due_date: string | null
          facility_code: string | null
          facility_id: string | null
          facility_name: string | null
          khr_per_usd: number | null
          last_paid_at: string | null
          litres: number | null
          notes: string | null
          order_id: string | null
          paid: number | null
          payment_status: string | null
          status: Database["public"]["Enums"]["order_status"] | null
          subtotal: number | null
          total: number | null
          units: number | null
          boxes: number | null
          samples: number | null
        }
        Relationships: []
      }
      order_totals: {
        Row: {
          discount: number | null
          order_id: string | null
          subtotal: number | null
          total: number | null
        }
        Relationships: []
      }
      product_stock: {
        Row: {
          facility_id: string | null
          product_id: string | null
          qty: number | null
        }
        Relationships: []
      }
      tank_levels: {
        Row: {
          active: boolean | null
          capacity_l: number | null
          code: string | null
          facility_code: string | null
          facility_id: string | null
          facility_name: string | null
          low_level_l: number | null
          name: string | null
          product_id: string | null
          product_name_en: string | null
          product_name_km: string | null
          tank_id: string | null
          volume_l: number | null
        }
        Relationships: []
      }
    }
    Functions: {
      admin_upsert_profile: {
        Args: {
          p_active?: boolean
          p_facility_id?: string
          p_full_name: string
          p_role: Database["public"]["Enums"]["user_role"]
          p_user_id: string
        }
        Returns: undefined
      }
      cancel_batch: { Args: { p_batch_id: string }; Returns: undefined }
      cancel_order: {
        Args: { p_order_id: string; p_reason: string }
        Returns: undefined
      }
      complete_batch: {
        Args: { p_actual_qty: number; p_batch_id: string }
        Returns: undefined
      }
      confirm_order: { Args: { p_order_id: string }; Returns: undefined }
      create_batch: {
        Args: {
          p_facility_id: string
          p_output_tank_id?: string
          p_product_id: string
          p_scheduled_for?: string
          p_supervisor_id?: string
          p_target_qty: number
        }
        Returns: string
      }
      create_order: {
        Args: {
          p_confirm?: boolean
          p_currency: Database["public"]["Enums"]["currency_code"]
          p_customer_id: string
          p_discount?: number
          /** null: the database fills it in (order_facility_id(), Phase 7b) */
          p_facility_id: string | null
          p_items: Json
          p_notes?: string
        }
        Returns: string
      }
      customer_phone_owner: {
        Args: { p_phone: string }
        Returns: { salesperson: string | null }[]
      }
      current_facility_id: { Args: never; Returns: string }
      current_user_role: {
        Args: never
        Returns: Database["public"]["Enums"]["user_role"]
      }
      is_role: {
        Args: { p_roles: Database["public"]["Enums"]["user_role"][] }
        Returns: boolean
      }
      mark_order_delivered: { Args: { p_order_id: string }; Returns: undefined }
      mark_pay_paid: {
        Args: {
          p_month: string
          p_pay_khr: number
          p_pay_usd: number
          p_salesperson_id: string
        }
        Returns: string
      }
      order_facility_id: { Args: never; Returns: string }
      record_movement: {
        Args: {
          p_facility_id?: string
          p_from_tank_id?: string
          p_product_id: string
          p_qty: number
          p_reason?: string
          p_to_tank_id?: string
          p_type: Database["public"]["Enums"]["movement_type"]
        }
        Returns: string
      }
      record_payment: {
        Args: {
          p_amount: number
          p_method: Database["public"]["Enums"]["payment_method"]
          p_order_id: string
          p_paid_at?: string
          p_reference?: string
        }
        Returns: string
      }
      salespeople_names: {
        Args: never
        Returns: {
          full_name: string
          id: string
          role: Database["public"]["Enums"]["user_role"]
        }[]
      }
      sales_pay: {
        Args: { p_month: string }
        Returns: {
          active: boolean
          counted_boxes: number
          earns: boolean
          first_boxes: number | null
          full_name: string
          orders: number
          own_boxes: number
          own_khr: number
          own_percent: number
          own_usd: number
          pay_khr: number
          pay_usd: number
          role: Database["public"]["Enums"]["user_role"]
          salesperson_id: string
          shared_boxes: number
          shared_khr: number
          shared_percent: number
          shared_usd: number
          usd_after: number | null
          usd_per_box: number
        }[]
      }
      sales_pay_orders: {
        Args: { p_month: string; p_salesperson_id: string }
        Returns: {
          boxes: number
          code: string
          confirmed_at: string
          currency: Database["public"]["Enums"]["currency_code"]
          customer_name: string
          earns: boolean
          order_id: string
          people: number
          sales: number
          shared: boolean
        }[]
      }
      sales_pay_skipped: {
        Args: { p_month: string }
        Returns: { name_en: string; pieces: number; product_id: string }[]
      }
      save_customer_shares: {
        Args: { p_customer_id: string; p_salesperson_ids: string[] }
        Returns: undefined
      }
      start_batch: { Args: { p_batch_id: string }; Returns: undefined }
      today_kh: { Args: never; Returns: string }
      void_pay_statement: {
        Args: { p_reason: string; p_statement_id: string }
        Returns: undefined
      }
      void_payment: {
        Args: { p_payment_id: string; p_reason: string }
        Returns: undefined
      }
    }
    Enums: {
      batch_status: "scheduled" | "in_progress" | "completed" | "cancelled"
      currency_code: "KHR" | "USD"
      movement_type: "IN" | "OUT" | "TRANSFER" | "ADJUSTMENT"
      order_status: "draft" | "confirmed" | "delivered" | "cancelled"
      payment_method: "cash" | "bank_transfer" | "khqr" | "cheque" | "other"
      product_unit: "L" | "unit"
      user_role: "owner" | "manager" | "staff_sales" | "staff_ops" | "customer"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      batch_status: ["scheduled", "in_progress", "completed", "cancelled"],
      currency_code: ["KHR", "USD"],
      movement_type: ["IN", "OUT", "TRANSFER", "ADJUSTMENT"],
      order_status: ["draft", "confirmed", "delivered", "cancelled"],
      payment_method: ["cash", "bank_transfer", "khqr", "cheque", "other"],
      product_unit: ["L", "unit"],
      user_role: ["owner", "manager", "staff_sales", "staff_ops", "customer"],
    },
  },
} as const
