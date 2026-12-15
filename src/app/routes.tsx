import { Link, Route, Routes } from 'react-router-dom';
import { CardDetailScreen } from '../screens/CardDetailScreen';
import { CardFormScreen } from '../screens/CardFormScreen';
import { DinnerCalculatorScreen } from '../screens/DinnerCalculatorScreen';
import { MainScreen } from '../screens/MainScreen';
import { RecurringScreen } from '../screens/RecurringScreen';
import { SettingsScreen } from '../screens/SettingsScreen';

function NotFoundScreen() {
  return (
    <div className="app-shell items-center justify-center p-6">
      <div className="panel w-full text-center">
        <h1 className="text-lg font-bold">페이지를 찾을 수 없습니다</h1>
        <p className="hint mt-2">주소가 올바른지 확인해 주세요.</p>
        <Link to="/" className="btn-primary mt-4 w-full">
          메인으로
        </Link>
      </div>
    </div>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<MainScreen />} />
      <Route path="/cards/new" element={<CardFormScreen mode="create" />} />
      <Route path="/cards/:cardId" element={<CardDetailScreen />} />
      <Route path="/cards/:cardId/edit" element={<CardFormScreen mode="edit" />} />
      <Route path="/recurring" element={<RecurringScreen />} />
      <Route path="/dinner-calculator" element={<DinnerCalculatorScreen />} />
      <Route path="/settings" element={<SettingsScreen />} />
      <Route path="*" element={<NotFoundScreen />} />
    </Routes>
  );
}
