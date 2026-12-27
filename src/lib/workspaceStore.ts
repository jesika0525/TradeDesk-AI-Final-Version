import { useCallback, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from './firebase';
import {
  SEED_CUSTOMERS,
  SEED_INVENTORY,
  SEED_ORDERS,
  SEED_TRACES,
  SEED_TRANSACTIONS,
} from '../data/seedData';
import { DEFAULT_GUARDRAIL_POLICY } from '../utils/futureAgiGuardrails';
import { extractStockDelta, nextSequenceNumber } from '../utils/businessMetrics';
import type {
  AiTrace,
  Customer,
  GuardrailPolicy,
  InventoryItem,
  Order,
  OrderStatus,
  PaymentStatus,
  Transaction,
  TransactionStatus,
} from '../types';

const STORAGE_KEY = 'tradedesk_demo_workspace_v2_inr';

interface DemoWorkspaceState {
  orders: Order[];
  transactions: Transaction[];
  inventory: InventoryItem[];
  customers: Customer[];
  traces: AiTrace[];
  policy: GuardrailPolicy;
}

function loadDemoWorkspace(): DemoWorkspaceState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DemoWorkspaceState>;
      if (
        Array.isArray(parsed.orders) &&
        Array.isArray(parsed.transactions) &&
        Array.isArray(parsed.inventory)
      ) {
        return {
          orders: parsed.orders,
          transactions: parsed.transactions,
          inventory: parsed.inventory,
          customers: Array.isArray(parsed.customers) ? parsed.customers : SEED_CUSTOMERS,
          traces: Array.isArray(parsed.traces) ? parsed.traces : SEED_TRACES,
          policy: parsed.policy ?? DEFAULT_GUARDRAIL_POLICY,
        };
      }
    }
  } catch {
    // Fallback to clean seed state
  }
  return {
    orders: SEED_ORDERS,
    transactions: SEED_TRANSACTIONS,
    inventory: SEED_INVENTORY,
    customers: SEED_CUSTOMERS,
    traces: SEED_TRACES,
    policy: DEFAULT_GUARDRAIL_POLICY,
  };
}

function saveDemoWorkspace(state: DemoWorkspaceState) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage quota ignored in demo mode
  }
}

function makeDocId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function useWorkspaceStore() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [demoState] = useState<DemoWorkspaceState>(() => loadDemoWorkspace());
  const [orders, setOrders] = useState<Order[]>(demoState.orders);
  const [transactions, setTransactions] = useState<Transaction[]>(demoState.transactions);
  const [inventory, setInventory] = useState<InventoryItem[]>(demoState.inventory);
  const [customers, setCustomers] = useState<Customer[]>(demoState.customers);
  const [traces, setTraces] = useState<AiTrace[]>(demoState.traces);
  const [policy, setPolicy] = useState<GuardrailPolicy>(demoState.policy);

  // Persist demo workspace locally whenever signed out
  useEffect(() => {
    if (!authReady || user) return;
    saveDemoWorkspace({ orders, transactions, inventory, customers, traces, policy });
  }, [authReady, user, orders, transactions, inventory, customers, traces, policy]);

  const loadCloudData = useCallback(async (uid: string) => {
    setLoadingData(true);
    setSyncError(null);
    try {
      const [ordSnap, txSnap, invSnap, custSnap, traceSnap, polSnap] = await Promise.all([
        getDocs(query(collection(db, `users/${uid}/orders`), where('ownerId', '==', uid), limit(100))),
        getDocs(query(collection(db, `users/${uid}/transactions`), where('ownerId', '==', uid), limit(100))),
        getDocs(query(collection(db, `users/${uid}/inventory`), where('ownerId', '==', uid), limit(100))),
        getDocs(query(collection(db, `users/${uid}/customers`), where('ownerId', '==', uid), limit(100))),
        getDocs(query(collection(db, `users/${uid}/aiTraces`), where('ownerId', '==', uid), limit(50))),
        getDoc(doc(db, `users/${uid}/settings`, 'guardrails')),
      ]);

      setOrders(ordSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) })));
      setTransactions(txSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Transaction, 'id'>) })));
      setInventory(invSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryItem, 'id'>) })));
      setCustomers(custSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Customer, 'id'>) })));
      const loadedTraces = traceSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AiTrace, 'id'>) }))
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
      setTraces(loadedTraces);

      if (polSnap.exists()) {
        const data = polSnap.data() as Partial<GuardrailPolicy>;
        setPolicy({
          piiMasking: data.piiMasking ?? DEFAULT_GUARDRAIL_POLICY.piiMasking,
          toxicityFilter: data.toxicityFilter ?? DEFAULT_GUARDRAIL_POLICY.toxicityFilter,
          promptInjectionShield:
            data.promptInjectionShield ?? DEFAULT_GUARDRAIL_POLICY.promptInjectionShield,
          financialPromiseGuard:
            data.financialPromiseGuard ?? DEFAULT_GUARDRAIL_POLICY.financialPromiseGuard,
          groundingThreshold:
            data.groundingThreshold ?? DEFAULT_GUARDRAIL_POLICY.groundingThreshold,
        });
      } else {
        setPolicy(DEFAULT_GUARDRAIL_POLICY);
      }
    } catch (err) {
      setSyncError('Could not load cloud workspace data. Please try again.');
      handleFirestoreError(err, OperationType.LIST, `users/${uid}`);
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
      if (currentUser) {
        void loadCloudData(currentUser.uid);
      } else {
        const restored = loadDemoWorkspace();
        setOrders(restored.orders);
        setTransactions(restored.transactions);
        setInventory(restored.inventory);
        setCustomers(restored.customers);
        setTraces(restored.traces);
        setPolicy(restored.policy);
        setSyncError(null);
      }
    });
    return unsub;
  }, [loadCloudData]);

  const signInWithGoogle = useCallback(async () => {
    setSyncError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in was cancelled.';
      if (!msg.includes('popup-closed-by-user')) {
        setSyncError('Unable to complete Google sign-in right now.');
      }
    }
  }, []);

  const signOutWorkspace = useCallback(async () => {
    await signOut(auth);
  }, []);

  const seedCloudSampleData = useCallback(async () => {
    if (!user) return;
    setLoadingData(true);
    try {
      const batch = writeBatch(db);
      for (const item of SEED_INVENTORY.slice(0, 4)) {
        batch.set(doc(db, `users/${user.uid}/inventory`, item.id), {
          ownerId: user.uid,
          sku: item.sku,
          name: item.name,
          category: item.category,
          supplier: item.supplier ?? '',
          stock: item.stock,
          reorderPoint: item.reorderPoint,
          unitCost: item.unitCost,
          unitPrice: item.unitPrice,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const ord of SEED_ORDERS.slice(0, 3)) {
        batch.set(doc(db, `users/${user.uid}/orders`, ord.id), {
          ownerId: user.uid,
          orderNumber: ord.orderNumber,
          customerName: ord.customerName,
          customerEmail: ord.customerEmail ?? '',
          channel: ord.channel,
          status: ord.status,
          paymentStatus: ord.paymentStatus,
          itemsSummary: ord.itemsSummary,
          skuId: ord.skuId ?? '',
          quantity: ord.quantity,
          totalAmount: ord.totalAmount,
          orderDate: ord.orderDate,
          notes: ord.notes ?? '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      for (const tx of SEED_TRANSACTIONS.slice(0, 3)) {
        batch.set(doc(db, `users/${user.uid}/transactions`, tx.id), {
          ownerId: user.uid,
          reference: tx.reference,
          type: tx.type,
          category: tx.category,
          counterparty: tx.counterparty,
          amount: tx.amount,
          status: tx.status,
          date: tx.date,
          dueDate: tx.dueDate ?? '',
          notes: tx.notes ?? '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      await loadCloudData(user.uid);
    } catch (err) {
      setSyncError('Unable to seed sample data.');
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
    } finally {
      setLoadingData(false);
    }
  }, [user, loadCloudData]);

  const addOrder = useCallback(
    async (input: Omit<Order, 'id' | 'orderNumber'>) => {
      const id = makeDocId('ord');
      const orderNumber = nextSequenceNumber(
        'ORD',
        orders.map((o) => o.orderNumber)
      );
      const created: Order = { ...input, id, orderNumber };
      setOrders((prev) => [created, ...prev]);

      // Adjust inventory stock when linked to a SKU
      if (input.skuId) {
        const targetSku = inventory.find((i) => i.id === input.skuId);
        if (targetSku) {
          const nextStock = extractStockDelta(targetSku.stock, input.quantity, 'decrement');
          setInventory((prev) =>
            prev.map((i) => (i.id === targetSku.id ? { ...i, stock: nextStock } : i))
          );
          if (user) {
            try {
              await updateDoc(doc(db, `users/${user.uid}/inventory`, targetSku.id), {
                stock: nextStock,
                updatedAt: serverTimestamp(),
              });
            } catch (err) {
              handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/inventory/${targetSku.id}`);
            }
          }
        }
      }

      if (user) {
        try {
          await setDoc(doc(db, `users/${user.uid}/orders`, id), {
            ownerId: user.uid,
            orderNumber,
            customerName: input.customerName,
            customerEmail: input.customerEmail ?? '',
            channel: input.channel,
            status: input.status,
            paymentStatus: input.paymentStatus,
            itemsSummary: input.itemsSummary,
            skuId: input.skuId ?? '',
            quantity: input.quantity,
            totalAmount: input.totalAmount,
            orderDate: input.orderDate,
            notes: input.notes ?? '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/orders/${id}`);
        }
      }
      return created;
    },
    [orders, inventory, user]
  );

  const updateOrderStatus = useCallback(
    async (id: string, status: OrderStatus, paymentStatus?: PaymentStatus) => {
      setOrders((prev) =>
        prev.map((o) =>
          o.id === id ? { ...o, status, paymentStatus: paymentStatus ?? o.paymentStatus } : o
        )
      );
      if (user) {
        try {
          const payload: Record<string, unknown> = {
            status,
            updatedAt: serverTimestamp(),
          };
          if (paymentStatus) payload.paymentStatus = paymentStatus;
          await updateDoc(doc(db, `users/${user.uid}/orders`, id), payload);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/orders/${id}`);
        }
      }
    },
    [user]
  );

  const deleteOrder = useCallback(
    async (id: string) => {
      setOrders((prev) => prev.filter((o) => o.id !== id));
      if (user) {
        try {
          await deleteDoc(doc(db, `users/${user.uid}/orders`, id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/orders/${id}`);
        }
      }
    },
    [user]
  );

  const addTransaction = useCallback(
    async (input: Omit<Transaction, 'id' | 'reference'>) => {
      const id = makeDocId('tx');
      const prefix = input.type === 'Income' ? 'INV' : 'EXP';
      const reference = nextSequenceNumber(
        prefix,
        transactions.map((t) => t.reference)
      );
      const created: Transaction = { ...input, id, reference };
      setTransactions((prev) => [created, ...prev]);

      if (user) {
        try {
          await setDoc(doc(db, `users/${user.uid}/transactions`, id), {
            ownerId: user.uid,
            reference,
            type: input.type,
            category: input.category,
            counterparty: input.counterparty,
            amount: input.amount,
            status: input.status,
            date: input.date,
            dueDate: input.dueDate ?? '',
            notes: input.notes ?? '',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/transactions/${id}`);
        }
      }
      return created;
    },
    [transactions, user]
  );

  const updateTransactionStatus = useCallback(
    async (id: string, status: TransactionStatus) => {
      setTransactions((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
      if (user) {
        try {
          await updateDoc(doc(db, `users/${user.uid}/transactions`, id), {
            status,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/transactions/${id}`);
        }
      }
    },
    [user]
  );

  const deleteTransaction = useCallback(
    async (id: string) => {
      setTransactions((prev) => prev.filter((t) => t.id !== id));
      if (user) {
        try {
          await deleteDoc(doc(db, `users/${user.uid}/transactions`, id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/transactions/${id}`);
        }
      }
    },
    [user]
  );

  const addInventoryItem = useCallback(
    async (input: Omit<InventoryItem, 'id'>) => {
      const id = makeDocId('inv');
      const created: InventoryItem = { ...input, id };
      setInventory((prev) => [created, ...prev]);
      if (user) {
        try {
          await setDoc(doc(db, `users/${user.uid}/inventory`, id), {
            ownerId: user.uid,
            sku: input.sku,
            name: input.name,
            category: input.category,
            supplier: input.supplier ?? '',
            stock: input.stock,
            reorderPoint: input.reorderPoint,
            unitCost: input.unitCost,
            unitPrice: input.unitPrice,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/inventory/${id}`);
        }
      }
      return created;
    },
    [user]
  );

  const adjustInventoryStock = useCallback(
    async (id: string, delta: number) => {
      const current = inventory.find((i) => i.id === id);
      if (!current) return;
      const nextStock = Math.max(0, current.stock + delta);
      setInventory((prev) => prev.map((i) => (i.id === id ? { ...i, stock: nextStock } : i)));
      if (user) {
        try {
          await updateDoc(doc(db, `users/${user.uid}/inventory`, id), {
            stock: nextStock,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/inventory/${id}`);
        }
      }
    },
    [inventory, user]
  );

  const recordTrace = useCallback(
    async (trace: AiTrace) => {
      const safeId = trace.id.replace(/[^a-zA-Z0-9_-]/g, '');
      const normalized: AiTrace = { ...trace, id: safeId };
      setTraces((prev) => [normalized, ...prev].slice(0, 50));
      if (user) {
        try {
          await setDoc(doc(db, `users/${user.uid}/aiTraces`, safeId), {
            ownerId: user.uid,
            traceId: normalized.traceId,
            source: normalized.source,
            engine: normalized.engine,
            verdict: normalized.verdict,
            inputPreview: normalized.inputPreview.slice(0, 400),
            outputPreview: normalized.outputPreview.slice(0, 400),
            latencyMs: normalized.latencyMs,
            groundingScore: normalized.groundingScore,
            policyCount: normalized.policyCount,
            failedRules: normalized.failedRules.slice(0, 20),
            timestamp: normalized.timestamp,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}/aiTraces/${safeId}`);
        }
      }
    },
    [user]
  );

  const updatePolicy = useCallback(
    async (next: GuardrailPolicy) => {
      setPolicy(next);
      if (user) {
        try {
          await setDoc(doc(db, `users/${user.uid}/settings`, 'guardrails'), {
            ownerId: user.uid,
            piiMasking: next.piiMasking,
            toxicityFilter: next.toxicityFilter,
            promptInjectionShield: next.promptInjectionShield,
            financialPromiseGuard: next.financialPromiseGuard,
            groundingThreshold: next.groundingThreshold,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/settings/guardrails`);
        }
      }
    },
    [user]
  );

  const resetDemoWorkspace = useCallback(() => {
    setOrders(SEED_ORDERS);
    setTransactions(SEED_TRANSACTIONS);
    setInventory(SEED_INVENTORY);
    setCustomers(SEED_CUSTOMERS);
    setTraces(SEED_TRACES);
    setPolicy(DEFAULT_GUARDRAIL_POLICY);
  }, []);

  return {
    user,
    authReady,
    loadingData,
    syncError,
    orders,
    transactions,
    inventory,
    customers,
    traces,
    policy,
    signInWithGoogle,
    signOutWorkspace,
    seedCloudSampleData,
    addOrder,
    updateOrderStatus,
    deleteOrder,
    addTransaction,
    updateTransactionStatus,
    deleteTransaction,
    addInventoryItem,
    adjustInventoryStock,
    recordTrace,
    updatePolicy,
    resetDemoWorkspace,
  };
}
