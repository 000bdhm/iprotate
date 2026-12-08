import ReactDOM from 'react-dom/client';
import './index.css';
import { LangProvider } from './components/lang-provider';
import App from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <LangProvider>
    <App />
  </LangProvider>
);
